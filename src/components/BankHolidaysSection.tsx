import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { BANK_HOLIDAY_REGIONS } from '../data/categories';
import type { BankHolidayRegion, FamilyEvent, StagedHolidayItem } from '../types';
import {
  diffDaysISO,
  formatCountdown,
  formatFullDate,
  getTodayISO,
  makeSafeId,
} from '../utils/dateUtils';
import { describeNetworkError, fetchWithTimeout } from '../utils/fetchUtils';
import { resolveApiUrl } from '../utils/apiClient';
import { writeStoredBankHolidays } from '../utils/schoolCalendarUtils';

interface BankHolidaysSectionProps {
  onEditEvent?: (event: FamilyEvent) => void;
}

export function BankHolidaysSection({ onEditEvent }: BankHolidaysSectionProps) {
  const { household, events, batchImportHolidays, showToast } = useFamily();
  const todayISO = getTodayISO();

  const [bankRegion, setBankRegion] = useState<BankHolidayRegion>(
    household?.bankHolidayRegion || 'england-and-wales'
  );
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [feedSourceLabel, setFeedSourceLabel] = useState('');
  const [staged, setStaged] = useState<StagedHolidayItem[]>([]);
  const [savedExpanded, setSavedExpanded] = useState(false);

  useEffect(() => {
    if (household?.bankHolidayRegion) {
      setBankRegion(household.bankHolidayRegion);
    }
  }, [household?.bankHolidayRegion]);

  const savedBankHolidays = useMemo(
    () =>
      events
        .filter((e) => e.category === 'bank_holiday' && e.endDate >= todayISO)
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [events, todayISO]
  );

  const existingSignatures = useMemo(() => {
    const tags = new Set<string>();
    const dates = new Set<string>();
    for (const e of events) {
      if (e.category !== 'bank_holiday') continue;
      if (e.sourceTag) tags.add(e.sourceTag);
      dates.add(e.startDate);
    }
    return { tags, dates };
  }, [events]);

  const handleFetch = async () => {
    setError('');
    setLoading(true);
    try {
      const resp = await fetchWithTimeout(
        resolveApiUrl(`/api/bank-holidays?division=${encodeURIComponent(bankRegion)}`),
        {},
        15_000
      );
      const rawText = await resp.text();
      let data: { error?: string; events?: unknown; source?: string } = {};
      if (rawText.trim()) {
        try {
          data = JSON.parse(rawText) as { error?: string; events?: unknown; source?: string };
        } catch {
          data = {};
        }
      }
      if (!resp.ok) {
        setError(data.error || 'Could not load UK bank holidays.');
        return;
      }

      const rawEvents = (Array.isArray(data.events) ? data.events : []) as Array<{
        title: string;
        date: string;
        notes?: string;
      }>;
      writeStoredBankHolidays(
        bankRegion,
        rawEvents
          .filter((ev) => typeof ev?.date === 'string' && ev.date.length === 10)
          .map((ev) => ({ date: ev.date, title: ev.title || 'Bank holiday' }))
      );
      const upcoming = rawEvents.filter((ev) => ev.date >= todayISO);
      const list = upcoming.length > 0 ? upcoming : rawEvents;

      const mapped: StagedHolidayItem[] = list.map((ev) => {
        const sourceTag = `govuk:${bankRegion}:${ev.date}`.slice(0, 120);
        const duplicate =
          existingSignatures.tags.has(sourceTag) || existingSignatures.dates.has(ev.date);
        return {
          id: makeSafeId('bh'),
          selected: !duplicate,
          isDuplicate: duplicate,
          title: ev.title,
          startDate: ev.date,
          endDate: ev.date,
          category: 'bank_holiday',
          childcareNeeded: false,
          location: '',
          memberIds: [],
          note: ev.notes || 'Official UK bank holiday',
          sourceTag,
          sourceUrl: 'https://www.gov.uk/bank-holidays',
        };
      });

      const regionLabel =
        BANK_HOLIDAY_REGIONS.find((r) => r.id === bankRegion)?.label || bankRegion;
      setFeedSourceLabel(
        `${regionLabel} · ${mapped.length} upcoming dates · ${
          data.source === 'gov.uk' ? 'Live GOV.UK feed' : 'Published offline fallback'
        }`
      );
      setStaged(mapped);
    } catch (err) {
      setError(
        describeNetworkError(
          err,
          'Could not load GOV.UK bank holidays right now. Please try again.'
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const selectedCount = staged.filter((i) => i.selected).length;

  const handleImport = async () => {
    if (selectedCount === 0) return;
    setImporting(true);
    try {
      const imported = await batchImportHolidays(staged);
      if (imported > 0) {
        setStaged([]);
        setFeedSourceLabel('');
      }
    } catch {
      showToast('Could not import bank holidays. Please try again.', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
      <div className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
                UK bank holidays
              </h3>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Import official GOV.UK bank holidays for your part of the UK. Saved dates still show on your Calendar and My Day.
            </p>
          </div>
          <a
            href="https://www.gov.uk/bank-holidays"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
          >
            GOV.UK feed
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <select
            aria-label="UK bank holiday region"
            value={bankRegion}
            onChange={(e) => setBankRegion(e.target.value as BankHolidayRegion)}
            className="flex-1 px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
          >
            {BANK_HOLIDAY_REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void handleFetch()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-stone-800 dark:text-stone-100 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Loading...' : 'Fetch bank holidays'}
          </button>
        </div>

        {error && (
          <div className="px-3.5 py-2.5 bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900 rounded-xl flex items-center justify-between gap-2 text-xs text-rose-800 dark:text-rose-200">
            <span>{error}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleFetch()}
                className="px-2 py-1 rounded-lg font-semibold bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/60 dark:hover:bg-rose-900 text-rose-900 dark:text-rose-100 disabled:opacity-50 whitespace-nowrap"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="p-1 text-rose-500 hover:text-rose-800 dark:hover:text-rose-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Saved bank holidays compact toggle */}
        <div className="pt-3 border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3 text-xs">
          <span className="text-stone-500 dark:text-stone-400 tabular-nums">
            {savedBankHolidays.length === 0
              ? 'No upcoming bank holidays saved yet'
              : `${savedBankHolidays.length} upcoming bank ${
                  savedBankHolidays.length === 1 ? 'holiday' : 'holidays'
                } on your calendar`}
          </span>
          {savedBankHolidays.length > 0 && (
            <button
              type="button"
              onClick={() => setSavedExpanded((v) => !v)}
              aria-expanded={savedExpanded}
              className="inline-flex items-center gap-1 font-medium text-stone-700 dark:text-stone-200 hover:text-brand-700 dark:hover:text-gold-400 whitespace-nowrap"
            >
              {savedExpanded ? (
                <>
                  Hide saved
                  <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  View saved
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Staged review table */}
      {staged.length > 0 && (
        <div className="border-t border-teal-200 dark:border-teal-900/60 bg-[#FDFBF5] dark:bg-[#111A2B]">
          <div className="px-5 py-3 flex items-center justify-between gap-3 border-b border-[#ECE6D6] dark:border-[#223250]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                Review before importing
              </p>
              <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                {feedSourceLabel} · Untick any dates you do not want added.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setStaged([]);
                setFeedSourceLabel('');
              }}
              aria-label="Discard staged bank holidays"
              className="p-1 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            <div className="px-5 py-2 flex items-center gap-3 bg-[#F4EFE0] dark:bg-[#1C2A45] text-[11px] font-medium text-stone-500 dark:text-stone-400">
              <input
                type="checkbox"
                aria-label="Select all bank holidays"
                checked={selectedCount === staged.length && staged.length > 0}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setStaged((prev) => prev.map((r) => ({ ...r, selected: checked })));
                }}
                className="w-3.5 h-3.5 rounded accent-brand-700"
              />
              <span>Select all ({staged.length})</span>
            </div>
            {staged.map((row) => (
              <label
                key={row.id}
                className={`px-5 py-2.5 flex items-center justify-between gap-3 cursor-pointer text-xs ${
                  row.selected ? 'bg-white dark:bg-[#152036]' : 'opacity-60'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    onChange={(e) =>
                      setStaged((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, selected: e.target.checked } : item
                        )
                      )
                    }
                    className="w-3.5 h-3.5 rounded accent-brand-700 shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="font-medium text-stone-900 dark:text-stone-100 block truncate">
                      {row.title}
                    </span>
                    {row.isDuplicate && (
                      <span className="text-[11px] text-amber-800 dark:text-amber-300">
                        Already on calendar
                      </span>
                    )}
                  </span>
                </span>
                <span className="text-stone-600 dark:text-stone-300 tabular-nums whitespace-nowrap shrink-0">
                  {formatFullDate(row.startDate)}
                </span>
              </label>
            ))}
          </div>

          <div className="px-5 py-3 border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setStaged([]);
                setFeedSourceLabel('');
              }}
              className="px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-white dark:hover:bg-[#1C2A45] rounded-xl"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleImport()}
              disabled={importing || selectedCount === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors"
            >
              {importing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Importing...
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Import {selectedCount} {selectedCount === 1 ? 'date' : 'dates'}
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Collapsible list of already-saved bank holidays */}
      {savedExpanded && savedBankHolidays.length > 0 && (
        <div className="border-t border-[#ECE6D6] dark:border-[#223250] divide-y divide-[#ECE6D6] dark:divide-[#223250]">
          {savedBankHolidays.map((ev) => {
            const daysAway = diffDaysISO(todayISO, ev.startDate);
            const inner = (
              <>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                    {ev.title}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    {formatFullDate(ev.startDate)}
                  </p>
                </div>
                <span className="text-xs font-medium text-teal-800 dark:text-teal-300 tabular-nums whitespace-nowrap shrink-0">
                  {formatCountdown(daysAway)}
                </span>
              </>
            );

            return onEditEvent ? (
              <button
                key={ev.id}
                type="button"
                onClick={() => onEditEvent(ev)}
                className="w-full px-5 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] transition-colors"
              >
                {inner}
              </button>
            ) : (
              <div
                key={ev.id}
                className="px-5 py-3 flex items-center justify-between gap-3"
              >
                {inner}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
