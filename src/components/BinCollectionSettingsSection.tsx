import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Recycle,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import {
  DEFAULT_BRIDGEND_PROPERTY_ID,
  formatBinShortLabel,
  projectBridgendCollections,
} from '../utils/binCollectionUtils';
import { formatDayHeading, formatShortDate, getTodayISO } from '../utils/dateUtils';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function BinCollectionSettingsSection() {
  const {
    binSettings,
    binSchedule,
    binSyncing,
    binLookupResult,
    updateBinSettings,
    syncBinCollections,
  } = useFamily();
  const isOnline = useOnlineStatus();

  const [propertyIdDraft, setPropertyIdDraft] = useState(
    binSettings.propertyId || DEFAULT_BRIDGEND_PROPERTY_ID
  );
  const [postcodeDraft, setPostcodeDraft] = useState(binSettings.postcode || '');
  const [houseDraft, setHouseDraft] = useState(binSettings.house || '');
  const [localError, setLocalError] = useState('');
  const [lastLookupMode, setLastLookupMode] = useState<'propertyId' | 'postcode'>('propertyId');

  useEffect(() => {
    setPropertyIdDraft(binSettings.propertyId || DEFAULT_BRIDGEND_PROPERTY_ID);
    setPostcodeDraft(binSettings.postcode || '');
    setHouseDraft(binSettings.house || '');
  }, [binSettings.propertyId, binSettings.postcode, binSettings.house]);

  const handleSyncByPropertyId = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setLastLookupMode('propertyId');
    if (!isOnline) {
      setLocalError('Internet connection is required to look up Bridgend bin dates.');
      return;
    }
    const cleanProp = propertyIdDraft.trim();
    if (!/^[0-9]{6,16}$/.test(cleanProp)) {
      setLocalError('Property ID must be 6–16 digits.');
      return;
    }
    await syncBinCollections({
      propertyId: cleanProp,
      postcode: postcodeDraft.trim().toUpperCase(),
      house: houseDraft.trim(),
      saveAsDefault: true,
      silent: false,
    });
  };

  const handlePostcodeLookup = async () => {
    setLocalError('');
    setLastLookupMode('postcode');
    if (!isOnline) {
      setLocalError('Internet connection is required to look up Bridgend bin dates.');
      return;
    }
    const cleanPostcode = postcodeDraft.trim().toUpperCase();
    const cleanHouse = houseDraft.trim();
    if (!cleanPostcode && !cleanHouse) {
      setLocalError('Enter a Bridgend postcode or street/house name to look up.');
      return;
    }
    const res = await syncBinCollections({
      propertyId: '',
      postcode: cleanPostcode,
      house: cleanHouse,
      saveAsDefault: true,
      silent: false,
    });
    if (res.ok && res.propertyId) {
      setPropertyIdDraft(res.propertyId);
    }
  };

  const handleSelectCandidate = async (candidatePropertyId: string) => {
    setLocalError('');
    setLastLookupMode('propertyId');
    setPropertyIdDraft(candidatePropertyId);
    await syncBinCollections({
      propertyId: candidatePropertyId,
      postcode: postcodeDraft.trim().toUpperCase(),
      house: houseDraft.trim(),
      saveAsDefault: true,
      silent: false,
    });
  };

  const todayISO = getTodayISO();
  const upcomingOccurrences = binSchedule?.services?.length
    ? projectBridgendCollections(binSchedule.services, todayISO, 8).slice(0, 4)
    : [];

  const activeAddress = binSchedule?.address || binSettings.address;
  const activePortalUrl =
    binSchedule?.portalUrl ||
    `https://bridgendportal.azurewebsites.net/property/${encodeURIComponent(
      binSettings.propertyId || DEFAULT_BRIDGEND_PROPERTY_ID
    )}`;
  const isPersistedTransientError =
    typeof binSettings.lastDiagnosticCode === 'string' &&
    binSettings.lastDiagnosticCode.startsWith('CLIENT_');
  const persistedPortalError = isPersistedTransientError ? '' : binSettings.lastError;

  const activeError =
    localError ||
    (binLookupResult && !binLookupResult.ok && binLookupResult.status !== 'ambiguous'
      ? binLookupResult.message
      : persistedPortalError);
  const activeDiagnosticCode =
    binLookupResult && !binLookupResult.ok
      ? binLookupResult.diagnosticCode
      : isPersistedTransientError
        ? ''
        : binSettings.lastDiagnosticCode;

  return (
    <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
            Bridgend bin &amp; recycling collection
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            Weekly recycling and alternating all-bins dates synced to Calendar, My Day, and reminders.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-stone-700 dark:text-stone-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={binSettings.autoSync !== false}
            onChange={(e) => void updateBinSettings({ autoSync: e.target.checked })}
            className="rounded border-[#DAD1BA] dark:border-[#33486E] text-brand-700 focus:ring-brand-500"
          />
          Auto-sync
        </label>
      </div>

      <form onSubmit={handleSyncByPropertyId} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="bin-property-id"
              className="block text-xs font-medium text-stone-600 dark:text-stone-400"
            >
              Bridgend property ID
            </label>
            <input
              id="bin-property-id"
              type="text"
              inputMode="numeric"
              maxLength={16}
              value={propertyIdDraft}
              onChange={(e) => {
                setLocalError('');
                setPropertyIdDraft(e.target.value.replace(/[^0-9]/g, ''));
              }}
              placeholder="Enter property ID"
              className="w-full px-3 py-2 text-sm font-mono bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bin-postcode"
              className="block text-xs font-medium text-stone-600 dark:text-stone-400"
            >
              Postcode (optional lookup)
            </label>
            <input
              id="bin-postcode"
              type="text"
              maxLength={20}
              value={postcodeDraft}
              onChange={(e) => {
                setLocalError('');
                setPostcodeDraft(e.target.value.toUpperCase());
              }}
              placeholder="Enter postcode"
              className="w-full px-3 py-2 text-sm font-mono uppercase bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="bin-house"
              className="block text-xs font-medium text-stone-600 dark:text-stone-400"
            >
              House no. / name (optional)
            </label>
            <input
              id="bin-house"
              type="text"
              maxLength={60}
              value={houseDraft}
              onChange={(e) => {
                setLocalError('');
                setHouseDraft(e.target.value);
              }}
              placeholder="House number or name"
              className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={binSyncing || !isOnline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors"
            >
              {binSyncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {binSyncing ? 'Syncing…' : 'Sync property ID'}
            </button>

            <button
              type="button"
              disabled={binSyncing || !isOnline}
              onClick={() => void handlePostcodeLookup()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-50 rounded-xl transition-colors"
            >
              <Search className="w-3.5 h-3.5" />
              Find by postcode
            </button>
          </div>

          <a
            href={activePortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
          >
            Bridgend portal
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        {!isOnline && (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            Offline — showing cached bin dates. Reconnect to run a new Bridgend lookup.
          </p>
        )}
      </form>

      {/* Ambiguous postcode candidate list */}
      {binLookupResult?.status === 'ambiguous' && binLookupResult.candidates.length > 0 && (
        <div className="p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] space-y-2">
          <p className="text-xs font-medium text-stone-800 dark:text-stone-200">
            {binLookupResult.message}
          </p>
          <div className="max-h-44 overflow-y-auto divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg bg-white dark:bg-[#152036]">
            {binLookupResult.candidates.map((cand) => (
              <button
                key={cand.propertyId}
                type="button"
                disabled={binSyncing}
                onClick={() => void handleSelectCandidate(cand.propertyId)}
                className="w-full px-3 py-2 text-left text-xs hover:bg-[#F4EFE0] dark:hover:bg-[#223250] flex items-center justify-between gap-2 transition-colors"
              >
                <span className="text-stone-800 dark:text-stone-200 truncate">{cand.address}</span>
                <span className="font-mono text-[11px] text-stone-400 shrink-0">
                  {cand.propertyId}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Diagnostic / error state */}
      {activeError && (
        <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-950 dark:text-amber-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-medium">{activeError}</p>
              <p className="text-[11px] opacity-80">
                {activeDiagnosticCode ? `Diagnostic: ${activeDiagnosticCode}` : ''}
                {binSchedule?.services?.length
                  ? `${activeDiagnosticCode ? ' · ' : ''}Showing cached offline dates.`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={binSyncing}
            onClick={() => {
              if (lastLookupMode === 'postcode' && (postcodeDraft.trim() || houseDraft.trim())) {
                void handlePostcodeLookup();
                return;
              }
              void syncBinCollections({
                propertyId: propertyIdDraft.trim() || DEFAULT_BRIDGEND_PROPERTY_ID,
                postcode: postcodeDraft.trim().toUpperCase(),
                house: houseDraft.trim(),
                saveAsDefault: true,
                silent: false,
              });
            }}
            className="px-2.5 py-1 rounded-lg font-semibold bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/60 dark:hover:bg-amber-900 text-amber-950 dark:text-amber-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Try again
          </button>
        </div>
      )}

      {/* Saved property + cached schedule preview */}
      {(activeAddress || upcomingOccurrences.length > 0) && (
        <div className="p-3 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-stone-800 dark:text-stone-200 font-medium min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="truncate">
                {activeAddress || `Property ${binSchedule?.propertyId || binSettings.propertyId}`}
              </span>
            </div>
            {binSchedule?.fetchedAt && (
              <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums shrink-0">
                Cached {formatShortDate(binSchedule.fetchedAt.slice(0, 10))}
              </span>
            )}
          </div>

          {upcomingOccurrences.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {upcomingOccurrences.map((occ) => {
                const isAll = occ.kind === 'all_bins';
                return (
                  <div
                    key={occ.date}
                    className="px-2.5 py-2 rounded-lg bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isAll ? (
                        <Trash2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : (
                        <Recycle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {formatBinShortLabel(occ.kind)}
                        </p>
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums truncate">
                          {formatDayHeading(occ.date)}
                          {occ.isPortalConfirmed ? ' · Portal' : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
