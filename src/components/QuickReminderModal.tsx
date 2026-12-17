import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BellPlus, CalendarOff, PawPrint, Pin, X } from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { REMINDER_TOPICS, isSelectablePillRole } from '../data/categories';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  LIMITS,
  type RecurrenceConfig,
  type RecurrenceRule,
  type ReminderTopic,
} from '../types';
import { addDaysISO, formatShortDate, getTodayISO, parseISODate } from '../utils/dateUtils';
import {
  findSchoolDayOffReason,
  formatSkippedReasonNote,
  resolveNextTermTimeSchoolDate,
} from '../utils/schoolCalendarUtils';
import { MemberAvatarSelector } from './MemberAvatar';
import { RecurrencePicker } from './RecurrencePicker';

interface QuickReminderModalProps {
  open: boolean;
  defaultDate?: string;
  defaultTopic?: ReminderTopic;
  onClose: () => void;
}

function getNextMondayISO(todayISO: string): string {
  const d = parseISODate(todayISO);
  const dow = d.getDay(); // 0 Sun .. 6 Sat
  const offset = dow === 1 ? 7 : (8 - dow) % 7 || 7;
  return addDaysISO(todayISO, offset);
}

export function QuickReminderModal({
  open,
  defaultDate = '',
  defaultTopic = 'other',
  onClose,
}: QuickReminderModalProps) {
  const { profiles, events, publicBankHolidays, addReminder } = useFamily();
  const todayISO = getTodayISO();

  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState<ReminderTopic>(defaultTopic);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState(defaultDate);
  const [recurrence, setRecurrence] = useState<RecurrenceRule>('none');
  const [recurrenceConfig, setRecurrenceConfig] = useState<RecurrenceConfig | null>(null);
  const [pinned, setPinned] = useState(false);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [autoSkipHolidays, setAutoSkipHolidays] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setTopic(defaultTopic);
    setMemberIds([]);
    setDueDate(defaultDate);
    setRecurrence('none');
    setRecurrenceConfig(null);
    setPinned(false);
    setNotes('');
    setShowNotes(false);
    setAutoSkipHolidays(true);
    setError('');
    const t = window.setTimeout(() => titleInputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open, defaultDate, defaultTopic]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  const allChildIds = useMemo(
    () => profiles.filter((p) => p.role === 'child').map((p) => p.id),
    [profiles]
  );

  // Put the most relevant people first for the chosen topic (e.g. children for school, pets for pet care)
  const orderedProfiles = useMemo(() => {
    return profiles
      .filter((p) => isSelectablePillRole(p.role))
      .sort((a, b) => {
        const rank = (role: string) => {
          if (topic === 'school') {
            return role === 'child' ? 0 : role === 'parent' ? 1 : 2;
          }
          if (topic === 'pet') {
            return role === 'pet' ? 0 : role === 'parent' ? 1 : 2;
          }
          return role === 'child' ? 0 : role === 'parent' ? 1 : role === 'pet' ? 2 : 3;
        };
        const diff = rank(a.role) - rank(b.role);
        return diff !== 0 ? diff : a.name.localeCompare(b.name, 'en-GB');
      });
  }, [profiles, topic]);

  const effectiveDueDate = dueDate || (recurrence !== 'none' ? todayISO : '');

  const schoolDayOff = useMemo(() => {
    if (topic !== 'school' || !effectiveDueDate) return null;
    return findSchoolDayOffReason(effectiveDueDate, memberIds, events, publicBankHolidays, allChildIds);
  }, [topic, effectiveDueDate, memberIds, events, publicBankHolidays, allChildIds]);

  const resolvedTermTime = useMemo(() => {
    if (topic !== 'school' || !effectiveDueDate || !schoolDayOff) return null;
    return resolveNextTermTimeSchoolDate(
      effectiveDueDate,
      recurrence,
      recurrenceConfig,
      memberIds,
      events,
      publicBankHolidays,
      { includeAnchor: true, allChildIds }
    );
  }, [
    topic,
    effectiveDueDate,
    schoolDayOff,
    recurrence,
    recurrenceConfig,
    memberIds,
    events,
    publicBankHolidays,
    allChildIds,
  ]);

  if (!open) return null;

  const toggleMember = (id: string) => {
    setMemberIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= LIMITS.MEMBER_IDS_MAX
          ? prev
          : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Please enter what you want to remember.');
      titleInputRef.current?.focus();
      return;
    }

    if (
      recurrence !== 'none' &&
      recurrenceConfig?.endType === 'date' &&
      recurrenceConfig.endDate &&
      effectiveDueDate &&
      recurrenceConfig.endDate < effectiveDueDate
    ) {
      setError('Repeat end date must be on or after the due date.');
      return;
    }

    if (
      topic === 'school' &&
      effectiveDueDate &&
      autoSkipHolidays &&
      resolvedTermTime?.exceededEndDate
    ) {
      setError('All repeat dates fall on holidays or inset days before the repeat end date.');
      return;
    }

    let finalDueDate = dueDate;
    let toastMessage: string | undefined;

    if (
      topic === 'school' &&
      effectiveDueDate &&
      autoSkipHolidays &&
      resolvedTermTime?.wasAdjusted &&
      !resolvedTermTime.exceededEndDate
    ) {
      finalDueDate = resolvedTermTime.nextDate;
      const reason = formatSkippedReasonNote(
        resolvedTermTime.skippedCount,
        resolvedTermTime.uniqueTitles
      );
      toastMessage = `Reminder saved for ${formatShortDate(finalDueDate)}${
        reason ? ` (${reason})` : ''
      }`;
    }

    setSaving(true);
    setError('');
    try {
      await addReminder({
        title: cleanTitle.slice(0, LIMITS.REMINDER_TITLE_MAX),
        topic,
        dueDate: finalDueDate,
        pinned,
        memberIds,
        notes: notes.trim().slice(0, LIMITS.REMINDER_NOTES_MAX),
        recurrence,
        recurrenceConfig: recurrence !== 'none' ? recurrenceConfig : null,
        toastMessage,
      });
      onClose();
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not save reminder.'));
    } finally {
      setSaving(false);
    }
  };

  const tomorrowISO = addDaysISO(todayISO, 1);
  const nextMonISO = getNextMondayISO(todayISO);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center pt-[var(--safe-top)] sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-reminder-title"
    >
      <div
        className="fixed inset-0 bg-stone-950/50 backdrop-blur-xs"
        onClick={() => !saving && onClose()}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full sm:max-w-lg max-h-[calc(94dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] bg-white dark:bg-[#152036] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden pb-safe">
        {/* Mobile drag handle affordance */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-[#33486E]" />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-gold-100 dark:bg-gold-400/15 text-brand-900 dark:text-gold-400 flex items-center justify-center shrink-0">
              <BellPlus className="w-4 h-4" />
            </span>
            <h2
              id="quick-reminder-title"
              className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-50 truncate"
            >
              Quick reminder
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close quick reminder"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-3.5">
          {error && (
            <div className="text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          {/* Title */}
          <div className="space-y-1">
            <label
              htmlFor="qr-title"
              className="block text-sm font-medium text-stone-800 dark:text-stone-200"
            >
              What needs remembering?
            </label>
            <input
              ref={titleInputRef}
              id="qr-title"
              type="text"
              required
              maxLength={LIMITS.REMINDER_TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. PE kit, swimming bag, car MOT, flea treatment"
              className="w-full px-3.5 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
            />
          </div>

          {/* Topic selector */}
          <div className="space-y-1.5">
            <span className="block text-sm font-medium text-stone-800 dark:text-stone-200">
              Topic
            </span>
            <div className="flex flex-wrap gap-1.5">
              {REMINDER_TOPICS.map((t) => {
                const active = topic === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTopic(t.id)}
                    aria-pressed={active}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100 shadow-xs'
                        : 'bg-[#FFFDF8] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                    }`}
                  >
                    {t.id === 'pet' && <PawPrint className="w-3 h-3 shrink-0" />}
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Who is it for? */}
          {orderedProfiles.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-stone-800 dark:text-stone-200">
                  Who is it for?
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
                ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
              />
            </div>
          )}

          {/* Due date + quick shortcuts */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="qr-due"
                className="text-xs font-semibold text-stone-700 dark:text-stone-300"
              >
                Due date <span className="font-normal text-stone-400">(optional)</span>
              </label>
              <div className="flex items-center gap-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDueDate(todayISO)}
                  className="px-2 py-0.5 rounded-lg bg-[#F4EFE0] dark:bg-[#1C2A45] text-stone-700 dark:text-stone-200 hover:bg-gold-100 dark:hover:bg-gold-400/20 font-medium"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setDueDate(tomorrowISO)}
                  className="px-2 py-0.5 rounded-lg bg-[#F4EFE0] dark:bg-[#1C2A45] text-stone-700 dark:text-stone-200 hover:bg-gold-100 dark:hover:bg-gold-400/20 font-medium"
                >
                  Tomorrow
                </button>
                <button
                  type="button"
                  onClick={() => setDueDate(nextMonISO)}
                  className="px-2 py-0.5 rounded-lg bg-[#F4EFE0] dark:bg-[#1C2A45] text-stone-700 dark:text-stone-200 hover:bg-gold-100 dark:hover:bg-gold-400/20 font-medium"
                >
                  Next Mon
                </button>
                {dueDate && (
                  <button
                    type="button"
                    onClick={() => setDueDate('')}
                    className="px-1.5 py-0.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <input
              id="qr-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 tabular-nums"
            />
          </div>

          {/* Live UK holiday / inset day notice for school reminders */}
          {schoolDayOff && resolvedTermTime && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 space-y-2 text-xs text-amber-950 dark:text-amber-100">
              <div className="flex items-start gap-2">
                <CalendarOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <p className="font-semibold">
                    Falls on {schoolDayOff.title} ({schoolDayOff.kindLabel.toLowerCase()})
                  </p>
                  {resolvedTermTime.wasAdjusted && !resolvedTermTime.exceededEndDate && (
                    <p className="text-amber-900/90 dark:text-amber-200/90">
                      Next term-time date: <span className="font-semibold">{formatShortDate(resolvedTermTime.nextDate)}</span>
                    </p>
                  )}
                </div>
              </div>
              {resolvedTermTime.wasAdjusted && !resolvedTermTime.exceededEndDate && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoSkipHolidays}
                      onChange={(e) => setAutoSkipHolidays(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-amber-700"
                    />
                    <span>Skip holidays &amp; inset days on save</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setDueDate(resolvedTermTime.nextDate)}
                    className="font-semibold text-amber-900 dark:text-amber-200 underline underline-offset-2"
                  >
                    Use {formatShortDate(resolvedTermTime.nextDate)}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Repeat picker */}
          <RecurrencePicker
            rule={recurrence}
            config={recurrenceConfig}
            anchorDate={dueDate || todayISO}
            mode="compact"
            idPrefix="qr-rec"
            onChange={(nextRule, nextConfig) => {
              setRecurrence(nextRule);
              setRecurrenceConfig(nextConfig);
            }}
          />

          {/* Pin + optional note */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-stone-700 dark:text-stone-300 cursor-pointer">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="w-4 h-4 rounded accent-brand-700 dark:accent-gold-400"
              />
              <Pin className="w-3.5 h-3.5 text-gold-600 dark:text-gold-400" />
              <span>Pin to My Day &amp; Kitchen display</span>
            </label>

            {!showNotes && (
              <button
                type="button"
                onClick={() => setShowNotes(true)}
                className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
              >
                + Add note
              </button>
            )}
          </div>

          {showNotes && (
            <textarea
              rows={2}
              maxLength={LIMITS.REMINDER_NOTES_MAX}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Extra details, e.g. trainers in blue bag, policy number..."
              aria-label="Reminder notes"
              className="w-full px-3 py-2 text-sm bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-none"
            />
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 transition-colors disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save reminder'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
