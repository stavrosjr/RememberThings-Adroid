import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarOff,
  CheckSquare,
  ChevronDown,
  PawPrint,
  Pin,
  Plus,
  Repeat,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  PET_REMINDER_PRESETS,
  REMINDER_TOPICS,
  isSelectablePillRole,
  type PetReminderPreset,
} from '../data/categories';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  LIMITS,
  type MemberColor,
  type RecurrenceConfig,
  type RecurrenceRule,
  type ReminderNote,
  type ReminderTopic,
} from '../types';
import { addDaysISO, diffDaysISO, formatCountdown, formatShortDate } from '../utils/dateUtils';
import { formatRecurrenceSummary } from '../utils/recurrenceUtils';
import {
  findSchoolDayOffReason,
  formatSkippedReasonNote,
  resolveNextTermTimeSchoolDate,
} from '../utils/schoolCalendarUtils';
import { MemberAvatarSelector, MemberAvatarStack } from './MemberAvatar';
import { PageHeader } from './PageHeader';
import { RecurrencePicker } from './RecurrencePicker';

const PET_COLOR_CYCLE: MemberColor[] = [
  'amber',
  'emerald',
  'orange',
  'cyan',
  'rose',
  'blue',
  'violet',
  'slate',
];

interface NotesViewProps {
  onAddReminder?: () => void;
}

export function NotesView({ onAddReminder }: NotesViewProps) {
  const {
    events,
    reminders,
    profiles,
    publicBankHolidays,
    addProfile,
    addReminder,
    updateReminder,
    toggleReminderComplete,
    toggleReminderPin,
    deleteReminder,
    showToast,
  } = useFamily();

  const todayISO = useLiveTodayISO();
  const [searchQuery, setSearchQuery] = useState('');
  const [topicFilter, setTopicFilter] = useState<ReminderTopic | 'all'>('all');
  const [selectedPetFilterId, setSelectedPetFilterId] = useState<string>('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [laterSectionOpen, setLaterSectionOpen] = useState(false);
  const [petPresetsOpen, setPetPresetsOpen] = useState(false);

  // Unified composer state
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState<ReminderTopic>('renewal');
  const [dueDate, setDueDate] = useState('');
  const [pinned, setPinned] = useState(false);
  const [notes, setNotes] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>('none');
  const [recurrenceConfig, setRecurrenceConfig] = useState<RecurrenceConfig | null>(null);
  const [autoSkipHolidays, setAutoSkipHolidays] = useState(true);
  const [saving, setSaving] = useState(false);

  // Inline "+ Add pet" helper when topic === 'pet'
  const [addingPetOpen, setAddingPetOpen] = useState(false);
  const [newPetName, setNewPetName] = useState('');
  const [savingNewPet, setSavingNewPet] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const focusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const selectableProfiles = useMemo(
    () => profiles.filter((p) => isSelectablePillRole(p.role)),
    [profiles]
  );

  const childProfiles = useMemo(
    () =>
      profiles
        .filter((p) => p.role === 'child')
        .sort((a, b) => a.name.localeCompare(b.name, 'en-GB')),
    [profiles]
  );
  const allChildIds = useMemo(() => childProfiles.map((p) => p.id), [childProfiles]);

  const petProfiles = useMemo(
    () =>
      profiles
        .filter((p) => p.role === 'pet')
        .sort((a, b) => a.name.localeCompare(b.name, 'en-GB')),
    [profiles]
  );

  const generalTopics = useMemo(
    () => REMINDER_TOPICS.filter((t) => t.id !== 'pet'),
    []
  );

  const openPetCount = useMemo(
    () => reminders.filter((r) => r.topic === 'pet' && !r.completed).length,
    [reminders]
  );

  const totalOpenCount = useMemo(
    () => reminders.filter((r) => !r.completed).length,
    [reminders]
  );

  const filteredReminders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...reminders]
      .filter((r) => (showCompleted ? true : !r.completed))
      .filter((r) => (topicFilter === 'all' ? true : r.topic === topicFilter))
      .filter((r) => {
        if (topicFilter !== 'pet' || selectedPetFilterId === 'all') return true;
        return r.memberIds.includes(selectedPetFilterId);
      })
      .filter((r) => {
        if (!q) return true;
        const memberNames = r.memberIds
          .map((id) => profileMap.get(id)?.name || '')
          .join(' ')
          .toLowerCase();
        return (
          r.title.toLowerCase().includes(q) ||
          r.notes.toLowerCase().includes(q) ||
          memberNames.includes(q)
        );
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return a.title.localeCompare(b.title, 'en-GB');
      });
  }, [reminders, showCompleted, topicFilter, selectedPetFilterId, searchQuery, profileMap]);

  const soonCutoffISO = useMemo(() => addDaysISO(todayISO, 7), [todayISO]);

  const { priorityReminders, laterReminders, completedReminders } = useMemo(() => {
    const priority: ReminderNote[] = [];
    const later: ReminderNote[] = [];
    const completed: ReminderNote[] = [];
    for (const r of filteredReminders) {
      if (r.completed) {
        completed.push(r);
      } else if (r.pinned || (r.dueDate && r.dueDate <= soonCutoffISO)) {
        priority.push(r);
      } else {
        later.push(r);
      }
    }
    return { priorityReminders: priority, laterReminders: later, completedReminders: completed };
  }, [filteredReminders, soonCutoffISO]);

  const schoolDayOffByRemId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSchoolDayOffReason>>();
    for (const r of filteredReminders) {
      if (!r.completed && r.topic === 'school' && r.dueDate) {
        map.set(
          r.id,
          findSchoolDayOffReason(r.dueDate, r.memberIds, events, publicBankHolidays, allChildIds)
        );
      }
    }
    return map;
  }, [filteredReminders, events, publicBankHolidays, allChildIds]);

  const composerCandidateDate = dueDate || (recurrence !== 'none' ? todayISO : '');
  const composerDayOffResolution = useMemo(() => {
    if (topic !== 'school' || !composerCandidateDate) return null;
    const childIdSet = new Set(allChildIds);
    const targetIds = memberIds.filter((id) => childIdSet.has(id));
    const reason = findSchoolDayOffReason(
      composerCandidateDate,
      targetIds,
      events,
      publicBankHolidays,
      allChildIds
    );
    if (!reason) return null;
    const resolved = resolveNextTermTimeSchoolDate(
      composerCandidateDate,
      recurrence,
      recurrenceConfig,
      targetIds,
      events,
      publicBankHolidays,
      { includeAnchor: true, allChildIds }
    );
    return { reason, resolved };
  }, [
    topic,
    composerCandidateDate,
    memberIds,
    allChildIds,
    events,
    publicBankHolidays,
    recurrence,
    recurrenceConfig,
  ]);

  const resetForm = (close = false) => {
    setEditingId(null);
    setTitle('');
    setTopic(topicFilter !== 'all' ? topicFilter : 'renewal');
    setDueDate('');
    setPinned(false);
    setNotes('');
    setRecurrence('none');
    setRecurrenceConfig(null);
    setAutoSkipHolidays(true);
    setMemberIds([]);
    setAddingPetOpen(false);
    setNewPetName('');
    if (close) setComposerOpen(false);
  };

  const openComposerWithTopic = (nextTopic?: ReminderTopic, preset?: PetReminderPreset) => {
    const resolvedTopic = nextTopic ?? (topicFilter !== 'all' ? topicFilter : 'renewal');
    setEditingId(null);
    setTopic(resolvedTopic);
    setTitle(preset ? preset.title : '');
    setNotes(preset ? preset.notes : '');
    const presetRule = preset?.recurrence ?? 'none';
    setRecurrence(presetRule);
    setRecurrenceConfig(preset?.recurrenceConfig ? { ...preset.recurrenceConfig } : null);
    setDueDate(presetRule !== 'none' ? todayISO : '');
    setPinned(false);
    setAutoSkipHolidays(true);
    setAddingPetOpen(false);
    setNewPetName('');

    if (resolvedTopic === 'pet') {
      if (selectedPetFilterId !== 'all' && petProfiles.some((p) => p.id === selectedPetFilterId)) {
        setMemberIds([selectedPetFilterId]);
      } else if (petProfiles.length === 1) {
        setMemberIds([petProfiles[0].id]);
      } else {
        setMemberIds([]);
      }
    } else {
      setMemberIds([]);
    }

    setComposerOpen(true);
    setConfirmDeleteId(null);
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      titleInputRef.current?.focus();
    }, 0);
  };

  const startEdit = (r: ReminderNote) => {
    setEditingId(r.id);
    setTitle(r.title);
    setTopic(r.topic);
    setDueDate(r.dueDate || '');
    setPinned(r.pinned);
    setNotes(r.notes || '');
    setRecurrence(r.recurrence || 'none');
    setRecurrenceConfig(r.recurrenceConfig ? { ...r.recurrenceConfig } : null);
    setAutoSkipHolidays(true);
    setMemberIds(r.memberIds || []);
    setAddingPetOpen(false);
    setNewPetName('');
    setComposerOpen(true);
    setConfirmDeleteId(null);
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      titleInputRef.current?.focus();
    }, 0);
  };

  const handleQuickAddPetProfile = async () => {
    const clean = newPetName.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
    if (!clean) return;
    setSavingNewPet(true);
    try {
      const color = PET_COLOR_CYCLE[petProfiles.length % PET_COLOR_CYCLE.length];
      const pid = await addProfile({
        name: clean,
        role: 'pet',
        color,
        birthYear: null,
      });
      if (pid) {
        setMemberIds((prev) =>
          prev.includes(pid) || prev.length >= LIMITS.MEMBER_IDS_MAX ? prev : [...prev, pid]
        );
      }
      setNewPetName('');
      setAddingPetOpen(false);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not add pet profile.'), 'error');
    } finally {
      setSavingNewPet(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (
      recurrence !== 'none' &&
      recurrenceConfig?.endType === 'date' &&
      recurrenceConfig.endDate &&
      composerCandidateDate &&
      recurrenceConfig.endDate < composerCandidateDate
    ) {
      showToast('Repeat end date must be on or after the due date.', 'error');
      return;
    }

    setSaving(true);
    try {
      const petIdSet = new Set(petProfiles.map((p) => p.id));
      const effectiveMemberIds =
        topic === 'school'
          ? memberIds.filter((id) => allChildIds.includes(id))
          : topic === 'pet'
            ? memberIds.filter((id) => petIdSet.has(id))
            : memberIds;
      let finalDueDate = dueDate;
      let toastMessage: string | undefined;

      if (topic === 'school' && autoSkipHolidays && composerCandidateDate) {
        const res = resolveNextTermTimeSchoolDate(
          composerCandidateDate,
          recurrence,
          recurrenceConfig,
          effectiveMemberIds,
          events,
          publicBankHolidays,
          { includeAnchor: true, allChildIds }
        );
        if (res.exceededEndDate) {
          showToast(
            'All repeat dates fall on holidays or inset days before the repeat end date.',
            'error'
          );
          return;
        }
        if (res.wasAdjusted) {
          finalDueDate = res.nextDate;
          const note = formatSkippedReasonNote(res.skippedCount, res.uniqueTitles);
          toastMessage = `${editingId ? 'Updated' : 'Saved'} for ${formatShortDate(res.nextDate)}${note ? ` (${note})` : ''}`;
        }
      }

      const payload = {
        title: title.trim().slice(0, LIMITS.REMINDER_TITLE_MAX),
        topic,
        dueDate: finalDueDate,
        pinned,
        memberIds: effectiveMemberIds,
        notes: notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
        recurrence,
        recurrenceConfig: recurrence !== 'none' ? recurrenceConfig : null,
        toastMessage,
      };
      if (editingId) {
        const existing = reminders.find((r) => r.id === editingId);
        await updateReminder(editingId, {
          ...payload,
          completed: existing?.completed ?? false,
          recurrenceCompleted: existing?.recurrenceCompleted ?? 0,
        });
      } else {
        await addReminder({ ...payload, completed: false });
      }
      resetForm(true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    await deleteReminder(id);
    if (editingId === id) resetForm(true);
    setConfirmDeleteId(null);
  };

  const showPetPresets = topicFilter === 'pet' || (composerOpen && topic === 'pet');
  const memberChoices =
    topic === 'school' ? childProfiles : topic === 'pet' ? petProfiles : selectableProfiles;

  const renderReminderRow = (r: ReminderNote) => {
    const topicLabel = REMINDER_TOPICS.find((t) => t.id === r.topic)?.label || 'General';
    const daysAway = r.dueDate ? diffDaysISO(todayISO, r.dueDate) : null;
    const isOverdue = daysAway !== null && daysAway < 0 && !r.completed;

    const metaParts: React.ReactNode[] = [];
    if (topicFilter === 'all') {
      metaParts.push(<span key="topic">{topicLabel}</span>);
    }
    if (r.dueDate) {
      metaParts.push(
        <span
          key="due"
          className={isOverdue ? 'text-rose-700 dark:text-rose-400 font-medium' : ''}
        >
          {isOverdue ? 'Overdue ' : 'Due '}
          {formatShortDate(r.dueDate)} ({formatCountdown(daysAway!)})
        </span>
      );
    }
    const dayOff = schoolDayOffByRemId.get(r.id) ?? null;
    if (dayOff) {
      metaParts.push(
        <span key="dayoff" className="text-gold-700 dark:text-gold-400 font-medium">
          Off school ({dayOff.title})
        </span>
      );
    }
    const repeatSummary =
      r.recurrence && r.recurrence !== 'none'
        ? formatRecurrenceSummary(r.recurrence, r.recurrenceConfig, r.recurrenceCompleted)
        : '';
    if (repeatSummary) {
      metaParts.push(
        <span key="repeat" className="inline-flex items-center gap-1">
          <Repeat className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>{repeatSummary}</span>
        </span>
      );
    }
    if (r.pinned) {
      metaParts.push(<span key="pinned">Pinned</span>);
    }
    if (metaParts.length === 0) {
      metaParts.push(<span key="fallback">{topicLabel}</span>);
    }

    return (
      <div
        key={r.id}
        className={`px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors ${
          r.completed ? 'opacity-60' : ''
        }`}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => void toggleReminderComplete(r)}
            aria-label={
              r.completed
                ? `Mark ${r.title} incomplete`
                : repeatSummary
                  ? `Complete ${r.title} and move to next repeat`
                  : `Mark ${r.title} done`
            }
            title={
              !r.completed && repeatSummary
                ? 'Tick off to move due date to the next cycle'
                : undefined
            }
            className="-ml-2 -mt-1.5 min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0 rounded-lg"
          >
            {r.completed ? (
              <CheckSquare className="w-4 h-4 text-brand-700 dark:text-gold-400" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => startEdit(r)}
            className="text-left min-w-0 flex-1 flex items-start gap-3 pt-0.5"
          >
            {r.memberIds.length > 0 ? (
              <MemberAvatarStack
                memberIds={r.memberIds}
                profileMap={profileMap}
                size="md"
                muted={r.completed}
                className="mt-0.5 shrink-0"
              />
            ) : r.topic === 'pet' ? (
              <span
                className="w-8 h-8 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5"
                aria-hidden="true"
              >
                <PawPrint className="w-4 h-4" />
              </span>
            ) : null}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div
                className={`text-sm font-medium ${
                  r.completed
                    ? 'line-through text-stone-400 dark:text-stone-500'
                    : 'text-stone-900 dark:text-stone-100'
                }`}
              >
                {r.title}
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                {metaParts.map((part, idx) => (
                  <React.Fragment key={idx}>
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    {part}
                  </React.Fragment>
                ))}
              </p>
              {r.notes && (
                <p className="text-xs text-stone-600 dark:text-stone-400 whitespace-pre-wrap pt-0.5">
                  {r.notes}
                </p>
              )}
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void toggleReminderPin(r)}
            aria-label={r.pinned ? 'Unpin reminder' : 'Pin reminder'}
            title={r.pinned ? 'Unpin from My Day' : 'Pin beside calendar'}
            className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg transition-colors ${
              r.pinned
                ? 'text-brand-800 dark:text-gold-400 bg-brand-50 dark:bg-brand-950/50'
                : 'text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDelete(r.id)}
            aria-label={`Delete ${r.title}`}
            className={`min-w-[40px] min-h-[40px] px-2 text-xs rounded-lg transition-colors inline-flex items-center justify-center gap-1 ${
              confirmDeleteId === r.id
                ? 'bg-rose-600 text-white'
                : 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDeleteId === r.id && <span>Delete</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader
        title="Reminders"
        subtitle={`${totalOpenCount} open · school, pets, renewals & household`}
        actions={
          <>
            <button
              type="button"
              onClick={() =>
                composerOpen ? resetForm(true) : openComposerWithTopic()
              }
              className="inline-flex items-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[44px] sm:min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap"
            >
              {composerOpen ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{composerOpen ? 'Close form' : 'Add reminder'}</span>
            </button>
            {onAddReminder && (
              <button
                type="button"
                onClick={onAddReminder}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                Quick modal
              </button>
            )}
          </>
        }
      />

      {/* Unified topic strip + Search + Show completed */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-x-auto scrollbar-none max-w-full">
          <button
            type="button"
            onClick={() => setTopicFilter('all')}
            className={`px-3 py-1.5 min-h-[32px] text-xs font-medium rounded-[10px] transition-colors whitespace-nowrap shrink-0 ${
              topicFilter === 'all'
                ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setTopicFilter(topicFilter === 'pet' ? 'all' : 'pet')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[32px] text-xs font-medium rounded-[10px] transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              topicFilter === 'pet'
                ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
            }`}
          >
            <PawPrint className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Pets{openPetCount > 0 ? ` (${openPetCount})` : ''}</span>
          </button>
          {generalTopics.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTopicFilter(topicFilter === t.id ? 'all' : t.id)}
              className={`px-3 py-1.5 min-h-[32px] text-xs font-medium rounded-[10px] transition-colors whitespace-nowrap shrink-0 ${
                topicFilter === t.id
                  ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                  : 'text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search reminders..."
              aria-label="Search reminders and pets"
              className="w-full pl-9 pr-3 py-2 min-h-[40px] sm:min-h-[36px] text-sm bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-400 cursor-pointer shrink-0 min-h-[36px]">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
              className="w-3.5 h-3.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
            />
            <span className="hidden sm:inline">Show completed</span>
            <span className="sm:hidden">Done</span>
          </label>
        </div>
      </div>

      {/* Contextual Pet Presets & Per-Pet Filter Strip when Pets is selected */}
      {showPetPresets && (
        <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl px-3.5 py-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none min-w-0 py-1">
              {topicFilter === 'pet' && petProfiles.length > 1 ? (
                <MemberAvatarSelector
                  profiles={petProfiles}
                  selectedIds={selectedPetFilterId === 'all' ? [] : [selectedPetFilterId]}
                  onToggle={(id) =>
                    setSelectedPetFilterId((prev) => (prev === id ? 'all' : id))
                  }
                  size="lg"
                  nowrapScroll
                  showCheckBadgeOnSelect={false}
                  ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
                  allOption={{
                    active: selectedPetFilterId === 'all',
                    label: 'All pets',
                    circleText: 'All',
                    onClick: () => setSelectedPetFilterId('all'),
                  }}
                />
              ) : (
                <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
                  Pet care tools
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPetPresetsOpen((v) => !v)}
              aria-expanded={petPresetsOpen}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
            >
              <span>Quick presets</span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  petPresetsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          {petPresetsOpen && (
            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#ECE6D6] dark:border-[#223250]">
              {PET_REMINDER_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => openComposerWithTopic('pet', preset)}
                  className="px-2.5 py-1 text-xs font-medium text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] rounded-lg transition-colors whitespace-nowrap"
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Unified Reminder Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              ref={titleInputRef}
              type="text"
              required
              maxLength={LIMITS.REMINDER_TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                topic === 'pet'
                  ? 'e.g. Flea & worming treatment, Kennel cough jab, Order kibble...'
                  : 'e.g. Renew Leo’s passport, Car MOT due, PE kit size 7–8...'
              }
              className="flex-1 px-3.5 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
            />
            <select
              aria-label="Reminder topic"
              value={topic}
              onChange={(e) => {
                const next = e.target.value as ReminderTopic;
                setTopic(next);
                setMemberIds([]);
              }}
              className="px-3 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            >
              {REMINDER_TOPICS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              type="date"
              aria-label="Optional due or renewal date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="px-3 py-2.5 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
          </div>

          <textarea
            rows={2}
            maxLength={LIMITS.REMINDER_NOTES_MAX}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={
              topic === 'pet'
                ? 'Optional details (vet clinic, dosage, microchip or insurance policy number)...'
                : 'Optional details (reference numbers, sizes, contact notes)...'
            }
            className="w-full px-3.5 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
          />

          <RecurrencePicker
            mode="compact"
            idPrefix="note-rec"
            rule={recurrence}
            config={recurrenceConfig}
            anchorDate={dueDate || todayISO}
            completedCount={
              editingId
                ? reminders.find((r) => r.id === editingId)?.recurrenceCompleted
                : undefined
            }
            helperHint="Ticking off moves to next due date"
            onChange={(nextRule, nextConfig) => {
              setRecurrence(nextRule);
              setRecurrenceConfig(nextConfig);
              if (nextRule !== 'none' && !dueDate) {
                setDueDate(todayISO);
              }
            }}
          />

          {composerDayOffResolution && (
            <div className="px-3.5 py-2.5 rounded-xl bg-gold-50 dark:bg-gold-400/10 border border-gold-300/80 dark:border-gold-400/30 flex flex-wrap items-center justify-between gap-2 text-xs text-brand-900 dark:text-gold-200">
              <span className="inline-flex items-center gap-2 min-w-0">
                <CalendarOff className="w-3.5 h-3.5 text-gold-700 dark:text-gold-400 shrink-0" />
                <span>
                  <strong>{formatShortDate(composerCandidateDate)}</strong> is{' '}
                  {composerDayOffResolution.reason.title} ({composerDayOffResolution.reason.kindLabel.toLowerCase()}).
                  {!composerDayOffResolution.resolved.exceededEndDate &&
                    composerDayOffResolution.resolved.wasAdjusted && (
                      <>
                        {' '}
                        Next term-time date:{' '}
                        <strong>{formatShortDate(composerDayOffResolution.resolved.nextDate)}</strong>.
                      </>
                    )}
                </span>
              </span>
              {!composerDayOffResolution.resolved.exceededEndDate &&
                composerDayOffResolution.resolved.wasAdjusted && (
                  <button
                    type="button"
                    onClick={() => setDueDate(composerDayOffResolution.resolved.nextDate)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-brand-900 bg-gold-400 hover:bg-gold-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Use {formatShortDate(composerDayOffResolution.resolved.nextDate)}
                  </button>
                )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                />
                Pin beside calendar
              </label>

              {topic === 'school' && (
                <label className="inline-flex items-center gap-1.5 text-xs text-stone-600 dark:text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSkipHolidays}
                    onChange={(e) => setAutoSkipHolidays(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-stone-300 dark:border-stone-600 accent-brand-700"
                  />
                  Auto-skip holidays &amp; inset days
                </label>
              )}

              {(memberChoices.length > 0 || topic === 'pet') && (
                <div className="flex flex-wrap items-start gap-2.5 w-full pt-0.5">
                  <MemberAvatarSelector
                    profiles={memberChoices}
                    selectedIds={memberIds}
                    onToggle={(id) =>
                      setMemberIds((prev) =>
                        prev.includes(id)
                          ? prev.filter((x) => x !== id)
                          : [...prev, id]
                      )
                    }
                    size="lg"
                    ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
                    addButton={
                      topic === 'pet' && !addingPetOpen
                        ? { label: 'Add pet', onClick: () => setAddingPetOpen(true) }
                        : undefined
                    }
                  />

                  {topic === 'pet' && addingPetOpen && (
                    <div className="inline-flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newPetName}
                        maxLength={LIMITS.PROFILE_NAME_MAX}
                        onChange={(e) => setNewPetName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleQuickAddPetProfile();
                          }
                        }}
                        placeholder="Pet name..."
                        aria-label="New pet name"
                        className="w-32 px-2.5 py-1 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                      />
                      <button
                        type="button"
                        disabled={savingNewPet || !newPetName.trim()}
                        onClick={() => void handleQuickAddPetProfile()}
                        className="px-2.5 py-1 text-xs font-medium text-white bg-stone-900 dark:bg-stone-100 dark:text-stone-950 disabled:opacity-50 rounded-lg"
                      >
                        {savingNewPet ? '...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingPetOpen(false);
                          setNewPetName('');
                        }}
                        className="text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200 px-1"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => resetForm(true)}
                className="px-3 py-2 min-h-[40px] text-xs font-medium text-stone-600 dark:text-stone-300 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !title.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs sm:text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                {saving ? 'Saving...' : editingId ? 'Save changes' : 'Save reminder'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Grouped Expandable Reminder Lists */}
      {filteredReminders.length === 0 ? (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <div className="px-6 py-10 text-center space-y-2.5">
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
              {searchQuery.trim()
                ? 'No reminders match your search'
                : topicFilter === 'pet'
                  ? 'No pet reminders yet'
                  : 'No reminders in this view'}
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400 max-w-md mx-auto">
              {topicFilter === 'pet'
                ? 'Tap Quick presets above or add a custom treatment, grooming, or insurance renewal.'
                : 'Keep track of school admin, renewals, shopping, and pet treatments in one shared list.'}
            </p>
            {!composerOpen && !searchQuery.trim() && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => openComposerWithTopic()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add reminder
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <div className="space-y-3">
          {priorityReminders.length > 0 && (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-stone-900 dark:text-stone-100">
                  Due soon &amp; pinned
                </h2>
                <span className="text-xs font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                  {priorityReminders.length}
                </span>
              </div>
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {priorityReminders.map((r) => renderReminderRow(r))}
              </div>
            </section>
          )}

          {laterReminders.length > 0 && (() => {
            const isLaterOpen =
              laterSectionOpen || priorityReminders.length === 0 || searchQuery.trim().length > 0;
            return (
              <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setLaterSectionOpen((v) => !v)}
                  aria-expanded={isLaterOpen}
                  className={`w-full px-4 sm:px-5 py-2.5 bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2 text-left hover:bg-[#F4EFE0]/70 dark:hover:bg-[#1C2A45] transition-colors ${
                    isLaterOpen ? 'border-b border-[#ECE6D6] dark:border-[#223250]' : ''
                  }`}
                >
                  <span className="font-display text-sm font-bold text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                    <span>Later &amp; ongoing</span>
                    <ChevronDown
                      className={`w-4 h-4 text-stone-400 transition-transform duration-150 ${
                        isLaterOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                  <span className="text-xs font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                    {laterReminders.length} {laterReminders.length === 1 ? 'item' : 'items'}
                  </span>
                </button>
                {isLaterOpen && (
                  <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                    {laterReminders.map((r) => renderReminderRow(r))}
                  </div>
                )}
              </section>
            );
          })()}

          {completedReminders.length > 0 && (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              <div className="px-4 sm:px-5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-stone-600 dark:text-stone-300">
                  Completed
                </h2>
                <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                  {completedReminders.length}
                </span>
              </div>
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {completedReminders.map((r) => renderReminderRow(r))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
