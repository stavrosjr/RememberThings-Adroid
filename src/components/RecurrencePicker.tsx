import { useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import { RECURRENCE_OPTIONS } from '../data/categories';
import {
  LIMITS,
  PATTERNS,
  type RecurrenceConfig,
  type RecurrenceEndType,
  type RecurrenceRule,
  type RecurrenceUnit,
  type WeekdayCode,
} from '../types';
import {
  WEEKDAY_ITEMS,
  formatRecurrenceSummary,
  isoToWeekdayCode,
  presetToBaseSpec,
  sortAndDedupeWeekdays,
  suggestDefaultEndDate,
} from '../utils/recurrenceUtils';

interface RecurrencePickerProps {
  rule: RecurrenceRule;
  config: RecurrenceConfig | null | undefined;
  anchorDate?: string;
  onChange: (nextRule: RecurrenceRule, nextConfig: RecurrenceConfig | null) => void;
  mode?: 'full' | 'compact';
  completedCount?: number;
  idPrefix?: string;
  label?: string;
  helperHint?: string;
}

const UNIT_OPTIONS: Array<{ id: RecurrenceUnit; singular: string; plural: string }> = [
  { id: 'day', singular: 'day', plural: 'days' },
  { id: 'week', singular: 'week', plural: 'weeks' },
  { id: 'month', singular: 'month', plural: 'months' },
  { id: 'year', singular: 'year', plural: 'years' },
];

export function RecurrencePicker({
  rule,
  config,
  anchorDate,
  onChange,
  mode = 'full',
  completedCount,
  idPrefix = 'rec',
  label = 'Repeat',
  helperHint,
}: RecurrencePickerProps) {
  const baseFromRule = presetToBaseSpec(rule);
  const currentInterval = config?.interval ?? baseFromRule.interval;
  const currentUnit: RecurrenceUnit = rule === 'custom' ? (config?.unit ?? 'week') : baseFromRule.unit;
  const currentWeekdays: WeekdayCode[] =
    rule === 'custom' && currentUnit === 'week' ? (config?.weekdays ?? []) : [];
  const currentEndType: RecurrenceEndType = config?.endType ?? 'never';
  const currentEndDate = config?.endDate ?? '';
  const currentEndCount = config?.endCount && config.endCount >= 1 ? config.endCount : 6;

  const [intervalDraft, setIntervalDraft] = useState(String(currentInterval));
  const [countDraft, setCountDraft] = useState(String(currentEndCount));

  useEffect(() => {
    setIntervalDraft(String(currentInterval));
  }, [currentInterval]);

  useEffect(() => {
    setCountDraft(String(currentEndCount));
  }, [currentEndCount]);

  const isCompact = mode === 'compact';

  const makeConfig = (overrides: Partial<RecurrenceConfig>, targetRule = rule): RecurrenceConfig => {
    const base = presetToBaseSpec(targetRule);
    const nextUnit = overrides.unit ?? (targetRule === 'custom' ? currentUnit : base.unit);
    const nextInterval = overrides.interval ?? (targetRule === 'custom' ? currentInterval : base.interval);
    const nextWeekdays =
      nextUnit === 'week' && targetRule === 'custom'
        ? sortAndDedupeWeekdays(overrides.weekdays ?? currentWeekdays)
        : [];
    const nextEndType = overrides.endType ?? currentEndType;
    const nextEndDate =
      nextEndType === 'date'
        ? (overrides.endDate ?? (currentEndDate || suggestDefaultEndDate(anchorDate, nextUnit)))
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

  const handleRuleChange = (nextRule: RecurrenceRule) => {
    if (nextRule === 'none') {
      onChange('none', null);
      return;
    }

    if (nextRule === 'custom') {
      // Seed custom interval/unit from whatever preset was active previously
      const prevBase = rule !== 'none' && rule !== 'custom' ? presetToBaseSpec(rule) : null;
      const seedUnit: RecurrenceUnit = prevBase?.unit ?? config?.unit ?? 'week';
      const seedInterval = prevBase?.interval ?? config?.interval ?? 1;
      const seedWeekdays: WeekdayCode[] =
        seedUnit === 'week'
          ? config?.weekdays && config.weekdays.length > 0
            ? config.weekdays
            : anchorDate && PATTERNS.DATE.test(anchorDate)
              ? [isoToWeekdayCode(anchorDate)]
              : []
          : [];
      onChange(
        'custom',
        makeConfig(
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

    // Preset rule: preserve any active stop rule (endDate / endCount)
    if (currentEndType === 'never') {
      onChange(nextRule, null);
    } else {
      const base = presetToBaseSpec(nextRule);
      onChange(
        nextRule,
        makeConfig(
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
      onChange('custom', makeConfig({ interval: parsed }, 'custom'));
    }
  };

  const handleIntervalBlur = () => {
    const parsed = Number.parseInt(intervalDraft, 10);
    const clamped = Number.isNaN(parsed)
      ? currentInterval
      : Math.min(LIMITS.RECURRENCE_INTERVAL_MAX, Math.max(LIMITS.RECURRENCE_INTERVAL_MIN, parsed));
    setIntervalDraft(String(clamped));
    if (clamped !== currentInterval) {
      onChange('custom', makeConfig({ interval: clamped }, 'custom'));
    }
  };

  const handleCountChange = (raw: string) => {
    setCountDraft(raw);
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isNaN(parsed) && parsed >= LIMITS.RECURRENCE_COUNT_MIN) {
      onChange(rule, makeConfig({ endCount: parsed }, rule));
    }
  };

  const handleCountBlur = () => {
    const parsed = Number.parseInt(countDraft, 10);
    const clamped = Number.isNaN(parsed)
      ? currentEndCount
      : Math.min(LIMITS.RECURRENCE_COUNT_MAX, Math.max(LIMITS.RECURRENCE_COUNT_MIN, parsed));
    setCountDraft(String(clamped));
    if (clamped !== currentEndCount) {
      onChange(rule, makeConfig({ endCount: clamped }, rule));
    }
  };

  const handleUnitChange = (nextUnit: RecurrenceUnit) => {
    const nextWeekdays: WeekdayCode[] =
      nextUnit === 'week'
        ? currentWeekdays.length > 0
          ? currentWeekdays
          : anchorDate && PATTERNS.DATE.test(anchorDate)
            ? [isoToWeekdayCode(anchorDate)]
            : []
        : [];
    onChange('custom', makeConfig({ unit: nextUnit, weekdays: nextWeekdays }, 'custom'));
  };

  const toggleWeekday = (code: WeekdayCode) => {
    const exists = currentWeekdays.includes(code);
    const next = exists
      ? currentWeekdays.filter((c) => c !== code)
      : [...currentWeekdays, code];
    onChange('custom', makeConfig({ weekdays: next }, 'custom'));
  };

  const handleEndTypeChange = (nextEndType: RecurrenceEndType) => {
    if (rule !== 'custom' && nextEndType === 'never') {
      onChange(rule, null);
      return;
    }
    onChange(
      rule,
      makeConfig(
        {
          endType: nextEndType,
          endDate:
            nextEndType === 'date'
              ? currentEndDate || suggestDefaultEndDate(anchorDate, currentUnit)
              : '',
          endCount: nextEndType === 'count' ? currentEndCount : 0,
        },
        rule
      )
    );
  };

  const summary = formatRecurrenceSummary(rule, config, completedCount);
  const inputSurface = isCompact
    ? 'bg-white dark:bg-[#111A2B]'
    : 'bg-[#FFFDF8] dark:bg-[#111A2B]';

  return (
    <div className="space-y-2.5">
      {/* Top preset row */}
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={`${idPrefix}-rule`}
          className={`inline-flex items-center gap-1.5 font-medium text-stone-700 dark:text-stone-300 shrink-0 ${
            isCompact ? 'text-xs' : 'text-sm'
          }`}
        >
          <Repeat
            className={`shrink-0 ${
              rule !== 'none'
                ? 'text-brand-700 dark:text-gold-400'
                : 'text-stone-400 dark:text-stone-500'
            } ${isCompact ? 'w-3.5 h-3.5' : 'w-4 h-4'}`}
            aria-hidden="true"
          />
          <span>{label}</span>
        </label>

        <select
          id={`${idPrefix}-rule`}
          aria-label="Repeat frequency"
          value={rule}
          onChange={(e) => handleRuleChange(e.target.value as RecurrenceRule)}
          className={`${inputSurface} border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-800 dark:text-stone-100 ${
            isCompact ? 'px-2.5 py-1.5 text-xs min-h-[36px]' : 'px-3 py-2 text-sm min-h-[40px]'
          }`}
        >
          {RECURRENCE_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </select>

        {rule !== 'none' && isCompact && (
          <div className="flex flex-wrap items-center gap-1.5">
            <label
              htmlFor={`${idPrefix}-end-type`}
              className="text-xs text-stone-500 dark:text-stone-400 pl-1"
            >
              Ends
            </label>
            <select
              id={`${idPrefix}-end-type`}
              aria-label="When repeat stops"
              value={currentEndType}
              onChange={(e) => handleEndTypeChange(e.target.value as RecurrenceEndType)}
              className={`${inputSurface} px-2.5 py-1.5 min-h-[36px] text-xs border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-800 dark:text-stone-100`}
            >
              <option value="never">Never</option>
              <option value="date">On date</option>
              <option value="count">After N times</option>
            </select>

            {currentEndType === 'date' && (
              <input
                type="date"
                aria-label="Repeat end date"
                min={anchorDate || undefined}
                value={currentEndDate}
                onChange={(e) => onChange(rule, makeConfig({ endDate: e.target.value }, rule))}
                className={`${inputSurface} px-2.5 py-1.5 min-h-[36px] text-xs tabular-nums border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
              />
            )}

            {currentEndType === 'count' && (
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="number"
                  aria-label="Number of repeats"
                  min={LIMITS.RECURRENCE_COUNT_MIN}
                  max={LIMITS.RECURRENCE_COUNT_MAX}
                  value={countDraft}
                  onChange={(e) => handleCountChange(e.target.value)}
                  onBlur={handleCountBlur}
                  className={`w-16 ${inputSurface} px-2.5 py-1.5 min-h-[36px] text-xs tabular-nums border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
                />
                <span className="text-xs text-stone-500 dark:text-stone-400">
                  {currentEndCount === 1 ? 'time' : 'times'}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Expanded custom interval & weekdays controls */}
      {rule === 'custom' && (
        <div className="pl-5 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={`${idPrefix}-interval`}
              className="text-xs font-medium text-stone-600 dark:text-stone-400"
            >
              Every
            </label>
            <input
              id={`${idPrefix}-interval`}
              type="number"
              inputMode="numeric"
              min={LIMITS.RECURRENCE_INTERVAL_MIN}
              max={LIMITS.RECURRENCE_INTERVAL_MAX}
              value={intervalDraft}
              onChange={(e) => handleIntervalChange(e.target.value)}
              onBlur={handleIntervalBlur}
              className={`w-20 ${inputSurface} px-3 py-1.5 min-h-[38px] text-sm tabular-nums border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
            />
            <select
              aria-label="Repeat interval unit"
              value={currentUnit}
              onChange={(e) => handleUnitChange(e.target.value as RecurrenceUnit)}
              className={`${inputSurface} px-3 py-1.5 min-h-[38px] text-sm border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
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
              <span className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                Repeat on
              </span>
              <div className="grid grid-cols-7 gap-1.5 max-w-xs" role="group" aria-label="Repeat weekdays">
                {WEEKDAY_ITEMS.map((day) => {
                  const selected = currentWeekdays.includes(day.code);
                  return (
                    <button
                      key={day.code}
                      type="button"
                      aria-label={day.full}
                      aria-pressed={selected}
                      onClick={() => toggleWeekday(day.code)}
                      className={`min-h-[38px] rounded-xl text-xs font-semibold border transition-colors ${
                        selected
                          ? 'bg-brand-700 dark:bg-gold-500 text-white dark:text-stone-950 border-brand-700 dark:border-gold-500'
                          : `${inputSurface} text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]`
                      }`}
                    >
                      <span className="sm:hidden">{day.letter}</span>
                      <span className="hidden sm:inline">{day.short}</span>
                    </button>
                  );
                })}
              </div>
              {currentWeekdays.length === 0 && (
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Leave blank to repeat on the start date’s day of the week.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full-mode stop rule selector */}
      {rule !== 'none' && !isCompact && (
        <div className="pl-5 flex flex-wrap items-center gap-2">
          <label
            htmlFor={`${idPrefix}-end-type`}
            className="text-xs font-medium text-stone-600 dark:text-stone-400"
          >
            Ends
          </label>
          <select
            id={`${idPrefix}-end-type`}
            aria-label="When repeat stops"
            value={currentEndType}
            onChange={(e) => handleEndTypeChange(e.target.value as RecurrenceEndType)}
            className={`${inputSurface} px-3 py-1.5 min-h-[38px] text-xs sm:text-sm border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-800 dark:text-stone-100`}
          >
            <option value="never">Never</option>
            <option value="date">On a date</option>
            <option value="count">After a number of times</option>
          </select>

          {currentEndType === 'date' && (
            <input
              type="date"
              aria-label="Repeat end date"
              min={anchorDate || undefined}
              value={currentEndDate}
              onChange={(e) => onChange(rule, makeConfig({ endDate: e.target.value }, rule))}
              className={`${inputSurface} px-3 py-1.5 min-h-[38px] text-xs sm:text-sm tabular-nums border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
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
                className={`w-20 ${inputSurface} px-3 py-1.5 min-h-[38px] text-xs sm:text-sm tabular-nums border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100`}
              />
              <span className="text-xs text-stone-500 dark:text-stone-400">
                {currentEndCount === 1 ? 'time' : 'times'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Quiet unboxed live UK summary line */}
      {rule !== 'none' && summary && (
        <p className="pl-5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
          {summary}
          {helperHint ? ` · ${helperHint}` : ''}
        </p>
      )}
    </div>
  );
}
