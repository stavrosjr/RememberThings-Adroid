import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isAdultWorkRole } from '../data/categories';
import { formatFirestoreUserError } from '../lib/firebase';
import { captureNativePhotoFile, isNativePlatform, triggerHaptic } from '../lib/nativePlatform';
import { MemberAvatarSelector } from './MemberAvatar';
import {
  LIMITS,
  PATTERNS,
  type MemberColor,
  type WorkRotaScanEntry,
  type WorkRotaScanResult,
  type WorkShiftCode,
  type WorkShiftDefaults,
} from '../types';
import { formatShortDate, getTodayISO, parseISODate } from '../utils/dateUtils';
import { resolveApiUrl } from '../utils/apiClient';
import {
  describeNetworkError,
  fetchWithTimeout,
  isNavigatorOffline,
} from '../utils/fetchUtils';
import {
  classifyWorkRotaDiffs,
  cloneWorkShiftDefaults,
  computeShiftWindow,
  DEFAULT_WORK_SHIFT_HOURS,
  prepareRotaScreenshotForScan,
  recomputeDiffItemWithDefaults,
  sanitizeWorkShiftDefaults,
  WORK_SHIFT_CODES,
  type DroppedWorkRotaEvent,
  type StagedWorkRotaDiffItem,
} from '../utils/workRotaUtils';

interface WorkRotaImportModalProps {
  open: boolean;
  initialProfileId?: string;
  onClose: () => void;
}

interface ScannedPage {
  id: string;
  file: File;
  fileName: string;
  previewUrl: string;
  mimeType?: string;
  dataBase64?: string;
  scanMode?: 'offline' | 'ai';
  status: 'queued' | 'scanning' | 'ready' | 'error';
  statusText?: string;
  errorMessage?: string;
  result?: WorkRotaScanResult;
}

type DiffFilterTab = 'changes' | 'starred' | 'all';

const COLOR_CYCLE: MemberColor[] = ['emerald', 'blue', 'violet', 'amber', 'rose', 'cyan', 'orange', 'slate'];

const DURATION_OPTIONS: Array<{ minutes: number; label: string }> = [
  { minutes: 240, label: '4 hrs' },
  { minutes: 300, label: '5 hrs' },
  { minutes: 360, label: '6 hrs' },
  { minutes: 420, label: '7 hrs' },
  { minutes: 450, label: '7.5 hrs' },
  { minutes: 480, label: '8 hrs' },
  { minutes: 510, label: '8.5 hrs' },
  { minutes: 540, label: '9 hrs' },
  { minutes: 600, label: '10 hrs' },
  { minutes: 660, label: '11 hrs' },
  { minutes: 720, label: '12 hrs' },
  { minutes: 750, label: '12.5 hrs' },
];

function formatWeekdayShort(iso: string): string {
  if (!PATTERNS.DATE.test(iso)) return iso;
  return parseISODate(iso).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function WorkRotaImportModal({
  open,
  initialProfileId,
  onClose,
}: WorkRotaImportModalProps) {
  const {
    profiles,
    events,
    workRotas,
    addProfile,
    saveWorkRotaDefaults,
    batchApplyWorkRota,
    showToast,
  } = useFamily();

  const candidateProfiles = useMemo(() => {
    return profiles
      .filter((p) => isAdultWorkRole(p.role))
      .sort((a, b) => {
        const rank = (role: string) => (role === 'parent' ? 0 : 1);
        const diff = rank(a.role) - rank(b.role);
        return diff !== 0 ? diff : a.name.localeCompare(b.name);
      });
  }, [profiles]);

  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [addingPerson, setAddingPerson] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  const [savingPerson, setSavingPerson] = useState(false);

  const [defaults, setDefaults] = useState<WorkShiftDefaults>(() =>
    cloneWorkShiftDefaults(DEFAULT_WORK_SHIFT_HOURS)
  );
  const [hoursOpen, setHoursOpen] = useState(false);
  const [savingDefaultsOnly, setSavingDefaultsOnly] = useState(false);

  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [diffItems, setDiffItems] = useState<StagedWorkRotaDiffItem[]>([]);
  const [droppedEvents, setDroppedEvents] = useState<DroppedWorkRotaEvent[]>([]);
  const [filterTab, setFilterTab] = useState<DiffFilterTab>('changes');
  const [lastUpdatedStamp, setLastUpdatedStamp] = useState('');
  const [monthLabels, setMonthLabels] = useState<string[]>([]);
  const [confidenceNotes, setConfidenceNotes] = useState<string[]>([]);

  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const savedConfig = useMemo(
    () => workRotas.find((w) => w.profileId === selectedProfileId) || null,
    [workRotas, selectedProfileId]
  );

  // Initialize selected profile & defaults only on modal open transition
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setError('');
    pagesRef.current.forEach((p) => {
      if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
    });
    setPages([]);
    setDiffItems([]);
    setDroppedEvents([]);
    setLastUpdatedStamp('');
    setMonthLabels([]);
    setConfidenceNotes([]);
    setFilterTab('changes');
    setAddingPerson(false);
    setNewPersonName('');

    const preferredId =
      initialProfileId && candidateProfiles.some((p) => p.id === initialProfileId)
        ? initialProfileId
        : workRotas[0]?.profileId && candidateProfiles.some((p) => p.id === workRotas[0].profileId)
          ? workRotas[0].profileId
          : candidateProfiles[0]?.id || '';

    setSelectedProfileId(preferredId);
    const cfg = workRotas.find((w) => w.profileId === preferredId);
    setDefaults(cloneWorkShiftDefaults(cfg?.defaultShifts || DEFAULT_WORK_SHIFT_HOURS));
    setHoursOpen(!cfg);
  }, [open, initialProfileId, candidateProfiles, workRotas]);

  useEffect(() => {
    if (!open || selectedProfileId || candidateProfiles.length === 0) return;
    const fallbackId = candidateProfiles[0].id;
    setSelectedProfileId(fallbackId);
    const cfg = workRotas.find((w) => w.profileId === fallbackId);
    setDefaults(cloneWorkShiftDefaults(cfg?.defaultShifts || DEFAULT_WORK_SHIFT_HOURS));
    setHoursOpen(!cfg);
  }, [open, selectedProfileId, candidateProfiles, workRotas]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, applying, onClose]);

  const rebuildDiffsFromPages = useCallback(
    (nextPages: ScannedPage[], activeProfileId: string, activeDefaults: WorkShiftDefaults) => {
      const readyPages = nextPages.filter((p) => p.status === 'ready' && p.result);
      if (readyPages.length === 0) {
        setDiffItems([]);
        setDroppedEvents([]);
        setLastUpdatedStamp('');
        setMonthLabels([]);
        setConfidenceNotes([]);
        return;
      }

      const mergedByDate = new Map<string, WorkRotaScanEntry>();
      let newestStamp = '';
      const months: string[] = [];
      const notes: string[] = [];

      for (const page of readyPages) {
        const res = page.result!;
        if (res.lastUpdatedStamp) newestStamp = res.lastUpdatedStamp;
        if (res.monthLabel && !months.includes(res.monthLabel)) {
          months.push(res.monthLabel);
        }
        if (res.confidenceNote && !notes.includes(res.confidenceNote)) {
          notes.push(res.confidenceNote);
        }
        for (const entry of res.entries) {
          const prev = mergedByDate.get(entry.date);
          if (!prev) {
            mergedByDate.set(entry.date, entry);
          } else if (entry.starred || prev.code === 'DO') {
            mergedByDate.set(entry.date, {
              ...entry,
              supersededCode: entry.supersededCode || prev.code,
              supersededRawLabel: entry.supersededRawLabel || prev.rawLabel,
            });
          } else {
            mergedByDate.set(entry.date, entry);
          }
        }
      }

      const mergedEntries = Array.from(mergedByDate.values()).sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      const { items, dropped } = classifyWorkRotaDiffs({
        entries: mergedEntries,
        existingEvents: events,
        defaults: activeDefaults,
        profileId: activeProfileId,
        lastUpdatedStamp: newestStamp,
      });

      setLastUpdatedStamp(newestStamp);
      setMonthLabels(months);
      setConfidenceNotes(notes);
      setDiffItems(items);
      setDroppedEvents(dropped);

      const hasActionable = items.some((it) => it.status !== 'unchanged');
      setFilterTab(hasActionable ? 'changes' : 'all');
    },
    [events]
  );

  const handleSelectProfile = (pid: string) => {
    setSelectedProfileId(pid);
    const cfg = workRotas.find((w) => w.profileId === pid);
    const nextDefaults = cloneWorkShiftDefaults(cfg?.defaultShifts || DEFAULT_WORK_SHIFT_HOURS);
    setDefaults(nextDefaults);
    if (pages.some((p) => p.status === 'ready')) {
      rebuildDiffsFromPages(pages, pid, nextDefaults);
    }
  };

  const handleUpdateDefaults = (updater: (prev: WorkShiftDefaults) => WorkShiftDefaults) => {
    const next = sanitizeWorkShiftDefaults(updater(defaults));
    setDefaults(next);
    setDiffItems((curr) =>
      curr.map((it) => recomputeDiffItemWithDefaults(it, next, lastUpdatedStamp))
    );
  };

  const pagesRef = useRef<ScannedPage[]>(pages);
  pagesRef.current = pages;
  const selectedProfileIdRef = useRef(selectedProfileId);
  selectedProfileIdRef.current = selectedProfileId;
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const rebuildDiffsRef = useRef(rebuildDiffsFromPages);
  rebuildDiffsRef.current = rebuildDiffsFromPages;
  const openRef = useRef(open);
  openRef.current = open;
  const queueRunningRef = useRef(false);
  const mountedRef = useRef(true);
  const scanAbortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      pagesRef.current.forEach((p) => {
        if (p.previewUrl.startsWith('blob:')) URL.revokeObjectURL(p.previewUrl);
      });
    };
  }, []);

  useEffect(() => {
    if (!open) {
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    }
  }, [open]);

  const readyPagesSignature = useMemo(
    () =>
      pages
        .filter((p) => p.status === 'ready')
        .map((p) => p.id)
        .join(','),
    [pages]
  );

  useEffect(() => {
    if (!open) return;
    rebuildDiffsRef.current(
      pagesRef.current,
      selectedProfileIdRef.current,
      defaultsRef.current
    );
  }, [open, readyPagesSignature]);

  const tryAiScanForPage = useCallback(
    async (
      pageId: string,
      mimeType: string,
      dataBase64: string
    ): Promise<{ ok: true; extracted: WorkRotaScanResult } | { ok: false; reason: string }> => {
      const retryDelaysMs = [1800];
      const maxAttempts = retryDelaysMs.length + 1;
      let lastReason = 'Smart AI could not read shifts from that screenshot.';

      const sleepInterruptible = (ms: number) =>
        new Promise<void>((resolve) => {
          if (retryTimerRef.current !== null) {
            window.clearTimeout(retryTimerRef.current);
          }
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            resolve();
          }, ms);
        });

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (!mountedRef.current || !openRef.current || !pagesRef.current.some((p) => p.id === pageId)) {
          return { ok: false, reason: 'Cancelled' };
        }
        if (isNavigatorOffline()) {
          return { ok: false, reason: 'Offline — switched to offline reader' };
        }
        try {
          scanAbortRef.current?.abort();
          const controller = new AbortController();
          scanAbortRef.current = controller;
          const resp = await fetchWithTimeout(
            resolveApiUrl('/api/scan-work-rota'),
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({ mimeType, dataBase64, referenceDate: getTodayISO() }),
            },
            55_000,
            controller.signal
          );
          if (!mountedRef.current || !openRef.current) {
            return { ok: false, reason: 'Cancelled' };
          }
          const contentType = (resp.headers.get('content-type') || '').toLowerCase();
          const json = contentType.includes('application/json')
            ? ((await resp.json().catch(() => null)) as
                | { ok?: boolean; extracted?: WorkRotaScanResult; error?: string }
                | null)
            : null;

          if (resp.ok && json?.ok && json.extracted && json.extracted.entries.length > 0) {
            return { ok: true, extracted: json.extracted };
          }

          if (json?.error) {
            lastReason = json.error;
          } else if (resp.ok && json?.ok && json.extracted?.entries?.length === 0) {
            lastReason = 'No shift codes spotted in that screenshot.';
          } else if (!contentType.includes('application/json')) {
            lastReason = `AI scan unavailable (HTTP ${resp.status})`;
          }

          const isRetryable =
            resp.status === 429 ||
            resp.status === 503 ||
            resp.status === 504 ||
            !contentType.includes('application/json');
          if (isRetryable && attempt < maxAttempts) {
            const delayMs = retryDelaysMs[attempt - 1];
            const busyLabel =
              resp.status === 429
                ? `AI busy — retrying (${attempt}/${retryDelaysMs.length})…`
                : `Reconnecting to smart AI (${attempt}/${retryDelaysMs.length})…`;
            setPages((prev) =>
              prev.map((p) =>
                p.id === pageId ? { ...p, status: 'scanning', statusText: busyLabel } : p
              )
            );
            await sleepInterruptible(delayMs);
            continue;
          }

          return { ok: false, reason: lastReason };
        } catch (netErr) {
          if (
            !mountedRef.current ||
            !openRef.current ||
            (scanAbortRef.current?.signal.aborted &&
              netErr instanceof DOMException &&
              netErr.name === 'AbortError')
          ) {
            return { ok: false, reason: 'Cancelled' };
          }
          lastReason = describeNetworkError(netErr, 'Network error during smart AI scan');
          if (!isNavigatorOffline() && attempt < maxAttempts) {
            setPages((prev) =>
              prev.map((p) =>
                p.id === pageId
                  ? {
                      ...p,
                      status: 'scanning',
                      statusText: `Connection busy — retrying (${attempt}/${retryDelaysMs.length})…`,
                    }
                  : p
              )
            );
            await sleepInterruptible(retryDelaysMs[attempt - 1]);
            continue;
          }
          return { ok: false, reason: lastReason };
        }
      }

      return { ok: false, reason: lastReason };
    },
    []
  );

  const runOfflineBackupForPage = useCallback(
    async (page: ScannedPage, prefixText = 'Reading rota offline…'): Promise<boolean> => {
      setPages((prev) =>
        prev.map((p) =>
          p.id === page.id
            ? { ...p, status: 'scanning', statusText: prefixText, errorMessage: undefined }
            : p
        )
      );

      try {
        const { scanWorkRotaOffline } = await import('../utils/offlineOcr');
        const extracted = await scanWorkRotaOffline(page.file, (info) => {
          if (!openRef.current) return;
          const pct = Math.max(0, Math.min(100, Math.round(info.progress * 100)));
          const label = pct > 0 ? `${prefixText.replace(/…$/, '')} (${pct}%)…` : prefixText;
          setPages((prev) =>
            prev.map((p) =>
              p.id === page.id && p.status === 'scanning' ? { ...p, statusText: label } : p
            )
          );
        });

        if (!openRef.current || !pagesRef.current.some((p) => p.id === page.id)) {
          return false;
        }

        if (extracted.entries.length === 0) {
          return false;
        }

        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  scanMode: 'offline' as const,
                  status: 'ready' as const,
                  statusText: undefined,
                  errorMessage: undefined,
                  result: extracted,
                }
              : p
          )
        );
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const drainScanQueue = useCallback(async () => {
    if (queueRunningRef.current) return;
    queueRunningRef.current = true;
    try {
      while (openRef.current) {
        const nextQueued = pagesRef.current.find((p) => p.status === 'queued');
        if (!nextQueued) break;

        setPages((prev) =>
          prev.map((p) =>
            p.id === nextQueued.id
              ? {
                  ...p,
                  status: 'scanning',
                  statusText: 'Reading rota with smart AI…',
                  errorMessage: undefined,
                }
              : p
          )
        );

        let aiFailureReason = '';
        try {
          let mimeType = nextQueued.mimeType;
          let dataBase64 = nextQueued.dataBase64;
          if (!mimeType || !dataBase64) {
            const prepared = await prepareRotaScreenshotForScan(nextQueued.file);
            mimeType = prepared.mimeType;
            dataBase64 = prepared.dataBase64;
            setPages((prev) =>
              prev.map((p) => (p.id === nextQueued.id ? { ...p, mimeType, dataBase64 } : p))
            );
          }

          if (!openRef.current || !pagesRef.current.some((p) => p.id === nextQueued.id)) {
            continue;
          }

          const aiResult = await tryAiScanForPage(nextQueued.id, mimeType, dataBase64);
          if (!openRef.current || !pagesRef.current.some((p) => p.id === nextQueued.id)) {
            continue;
          }

          if (aiResult.ok) {
            setPages((prev) =>
              prev.map((p) =>
                p.id === nextQueued.id
                  ? {
                      ...p,
                      scanMode: 'ai' as const,
                      status: 'ready' as const,
                      statusText: undefined,
                      errorMessage: undefined,
                      result: aiResult.extracted,
                    }
                  : p
              )
            );
            continue;
          }
          aiFailureReason = aiResult.reason;
        } catch (err) {
          aiFailureReason =
            err instanceof Error ? err.message : 'Smart AI reader unavailable.';
        }

        // Automatic offline backup whenever smart AI fails or spots no shifts
        const offlineOk = await runOfflineBackupForPage(
          nextQueued,
          'Using offline backup reader…'
        );
        if (!offlineOk && openRef.current && pagesRef.current.some((p) => p.id === nextQueued.id)) {
          setPages((prev) =>
            prev.map((p) =>
              p.id === nextQueued.id
                ? {
                    ...p,
                    status: 'error',
                    statusText: undefined,
                    errorMessage:
                      aiFailureReason ||
                      'Could not spot shift codes in that screenshot. Try a sharper crop and retry.',
                  }
                : p
            )
          );
        }
      }
    } finally {
      queueRunningRef.current = false;
      if (openRef.current && pagesRef.current.some((p) => p.status === 'queued')) {
        void drainScanQueue();
      }
    }
  }, [runOfflineBackupForPage, tryAiScanForPage]);

  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return;
      setError('');
      const remainingSlots = Math.max(0, 5 - pagesRef.current.length);
      if (remainingSlots === 0) {
        setError('You can scan up to 5 rota screenshots in one batch.');
        return;
      }
      const chosen = Array.from(fileList).slice(0, remainingSlots);
      const preparedPages: ScannedPage[] = [];

      for (const file of chosen) {
        if (!file.type.startsWith('image/')) {
          setError('Please pick a PNG, JPG, or WebP rota screenshot.');
          continue;
        }
        if (file.size === 0) {
          setError('That screenshot file appears empty. Please choose another image.');
          continue;
        }
        if (file.size > 20 * 1024 * 1024) {
          setError('Screenshot is larger than 20 MB. Please choose a smaller image.');
          continue;
        }
        const previewUrl = URL.createObjectURL(file);
        preparedPages.push({
          id: makeLocalId('rota_pg'),
          file,
          fileName: file.name || 'Rota screenshot',
          previewUrl,
          status: 'queued',
        });
      }

      if (preparedPages.length > 0) {
        const nextSnapshot = [...pagesRef.current, ...preparedPages];
        pagesRef.current = nextSnapshot;
        setPages(nextSnapshot);
        void drainScanQueue();
      }
    },
    [drainScanQueue]
  );

  // Support Ctrl/Cmd+V pasting a screenshot directly into the modal
  useEffect(() => {
    if (!open) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleFilesSelected(imageFiles);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, handleFilesSelected]);

  const summaryCounts = useMemo(() => {
    let newCount = 0;
    let starredCount = 0;
    let changedCount = 0;
    let unchangedCount = 0;
    let selectedCount = 0;
    for (const it of diffItems) {
      if (it.status === 'new') newCount++;
      else if (it.status === 'updated_star') starredCount++;
      else if (it.status === 'changed') changedCount++;
      else unchangedCount++;
      if (it.selected) selectedCount++;
    }
    return {
      total: diffItems.length,
      newCount,
      starredCount,
      changedCount,
      unchangedCount,
      selectedCount,
    };
  }, [diffItems]);

  const visibleDiffItems = useMemo(() => {
    if (filterTab === 'changes') {
      return diffItems.filter((it) => it.status !== 'unchanged');
    }
    if (filterTab === 'starred') {
      return diffItems.filter((it) => it.starred || it.status === 'updated_star');
    }
    return diffItems;
  }, [diffItems, filterTab]);

  if (!open) return null;

  const handleRemovePage = (pageId: string) => {
    const removed = pagesRef.current.find((p) => p.id === pageId);
    if (removed?.previewUrl.startsWith('blob:')) URL.revokeObjectURL(removed.previewUrl);
    setPages((prev) => prev.filter((p) => p.id !== pageId));
  };

  const handleRetryPage = (page: ScannedPage) => {
    const nextSnapshot = pagesRef.current.map((p) =>
      p.id === page.id
        ? { ...p, status: 'queued' as const, statusText: undefined, errorMessage: undefined }
        : p
    );
    pagesRef.current = nextSnapshot;
    setPages(nextSnapshot);
    void drainScanQueue();
  };

  const handleAiRetryPage = async (page: ScannedPage) => {
    setError('');
    setPages((prev) =>
      prev.map((p) =>
        p.id === page.id
          ? {
              ...p,
              status: 'scanning',
              statusText: 'Reading rota with smart AI…',
              errorMessage: undefined,
            }
          : p
      )
    );
    try {
      let mimeType = page.mimeType;
      let dataBase64 = page.dataBase64;
      if (!mimeType || !dataBase64) {
        const prepared = await prepareRotaScreenshotForScan(page.file);
        mimeType = prepared.mimeType;
        dataBase64 = prepared.dataBase64;
        setPages((prev) =>
          prev.map((p) => (p.id === page.id ? { ...p, mimeType, dataBase64 } : p))
        );
      }
      const aiResult = await tryAiScanForPage(page.id, mimeType, dataBase64);
      if (!openRef.current || !pagesRef.current.some((p) => p.id === page.id)) return;
      if (aiResult.ok) {
        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? {
                  ...p,
                  scanMode: 'ai' as const,
                  status: 'ready' as const,
                  statusText: undefined,
                  errorMessage: undefined,
                  result: aiResult.extracted,
                }
              : p
          )
        );
      } else {
        setPages((prev) =>
          prev.map((p) =>
            p.id === page.id
              ? { ...p, status: 'error', statusText: undefined, errorMessage: aiResult.reason }
              : p
          )
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not prepare image for smart AI scan.';
      setPages((prev) =>
        prev.map((p) =>
          p.id === page.id
            ? { ...p, status: 'error', statusText: undefined, errorMessage: msg }
            : p
        )
      );
    }
  };

  const handleOfflineScanPage = async (page: ScannedPage) => {
    setError('');
    const ok = await runOfflineBackupForPage(page, 'Reading rota offline…');
    if (!ok && openRef.current && pagesRef.current.some((p) => p.id === page.id)) {
      setPages((prev) =>
        prev.map((p) =>
          p.id === page.id
            ? {
                ...p,
                status: 'error',
                statusText: undefined,
                errorMessage: 'Offline reader could not spot shift codes in that screenshot.',
              }
            : p
        )
      );
    }
  };

  const handleQuickAddPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPersonName.trim().slice(0, LIMITS.PROFILE_NAME_MAX);
    if (!clean) return;
    setSavingPerson(true);
    setError('');
    try {
      const color = COLOR_CYCLE[profiles.length % COLOR_CYCLE.length];
      const pid = await addProfile({
        name: clean,
        role: 'parent',
        color,
        birthYear: null,
      });
      if (pid) {
        handleSelectProfile(pid);
      }
      setNewPersonName('');
      setAddingPerson(false);
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not add person.'));
    } finally {
      setSavingPerson(false);
    }
  };

  const handleSaveDefaultsOnly = async () => {
    if (!selectedProfileId) return;
    setSavingDefaultsOnly(true);
    setError('');
    try {
      await saveWorkRotaDefaults(selectedProfileId, defaults);
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not save default shift hours.'));
    } finally {
      setSavingDefaultsOnly(false);
    }
  };

  const handleChangeItemCode = (date: string, nextCode: WorkShiftCode) => {
    setDiffItems((prev) =>
      prev.map((it) => {
        if (it.date !== date) return it;
        const computed = computeShiftWindow(
          {
            code: nextCode,
            rawLabel: nextCode === it.code ? it.rawLabel : nextCode,
            printedStartTime: nextCode === 'D' ? it.printedStartTime || defaults.D.defaultStartTime : '',
            starred: it.starred,
            supersededCode: it.supersededCode,
            supersededRawLabel: it.supersededRawLabel,
            lastUpdatedStamp,
          },
          defaults
        );
        return {
          ...it,
          code: nextCode,
          rawLabel: nextCode === it.code ? it.rawLabel : nextCode,
          allDay: computed.allDay,
          startTime: computed.startTime,
          endTime: computed.endTime,
          overnight: computed.overnight,
          title: computed.title,
          notes: computed.notes,
          selected: true,
          status: it.existingEvent ? (it.starred ? 'updated_star' : 'changed') : 'new',
        };
      })
    );
  };

  const handleChangeItemTime = (date: string, field: 'startTime' | 'endTime', value: string) => {
    setDiffItems((prev) =>
      prev.map((it) => {
        if (it.date !== date) return it;
        const nextStart = field === 'startTime' ? value : it.startTime;
        const nextEnd = field === 'endTime' ? value : it.endTime;
        const overnight = Boolean(nextStart && nextEnd && nextEnd <= nextStart);
        const updatedTitle =
          it.code === 'D' && nextStart ? `${defaults.D.label} (D ${nextStart})` : it.title;
        return {
          ...it,
          startTime: nextStart,
          endTime: nextEnd,
          printedStartTime: field === 'startTime' ? nextStart : it.printedStartTime,
          overnight,
          title: updatedTitle,
          selected: true,
          status: it.existingEvent ? (it.starred ? 'updated_star' : 'changed') : 'new',
        };
      })
    );
  };

  const toggleItemSelected = (date: string) => {
    setDiffItems((prev) =>
      prev.map((it) => (it.date === date ? { ...it, selected: !it.selected } : it))
    );
  };

  const toggleAllVisible = (selectAll: boolean) => {
    const visibleDates = new Set(visibleDiffItems.map((it) => it.date));
    setDiffItems((prev) =>
      prev.map((it) => (visibleDates.has(it.date) ? { ...it, selected: selectAll } : it))
    );
  };

  const removedSelectedCount = droppedEvents.filter((d) => d.selectedToRemove).length;
  const isScanning = pages.some((p) => p.status === 'scanning' || p.status === 'queued');
  const selectedProfile = candidateProfiles.find((p) => p.id === selectedProfileId) || null;

  const handleApply = async () => {
    if (!selectedProfileId) {
      setError('Select or add the person whose rota you are importing.');
      return;
    }
    if (summaryCounts.selectedCount === 0 && removedSelectedCount === 0) {
      showToast('No changes selected to apply');
      onClose();
      return;
    }

    setApplying(true);
    setError('');
    try {
      await batchApplyWorkRota({
        profileId: selectedProfileId,
        defaults,
        lastUpdatedStamp,
        items: diffItems,
        droppedToRemove: droppedEvents,
      });
      onClose();
    } catch (err) {
      setError(formatFirestoreUserError(err, 'Could not save rota updates.'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center pt-[var(--safe-top)] sm:p-4 bg-stone-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="work-rota-modal-title"
    >
      <div className="w-full sm:max-w-3xl bg-white dark:bg-[#152036] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[calc(94dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3 shrink-0 bg-[#FDFBF5] dark:bg-[#111A2B]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
              <Briefcase className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h2
                id="work-rota-modal-title"
                className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-50 truncate"
              >
                Import work rota
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                Reads LD, TW, N, D, DO &amp; ★ updates cleanly without duplicates
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            aria-label="Close work rota importer"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#ECE6D6]/70 dark:hover:bg-[#1C2A45] transition-colors"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Person selector */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-stone-700 dark:text-stone-200">
                Whose rota is this?
              </label>
              <button
                type="button"
                onClick={() => setAddingPerson((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Add person
              </button>
            </div>

            {candidateProfiles.length > 0 && (
              <MemberAvatarSelector
                profiles={candidateProfiles}
                selectedIds={selectedProfileId ? [selectedProfileId] : []}
                onToggle={(id) => handleSelectProfile(id)}
                size="xl"
                ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
              />
            )}

            {(addingPerson || candidateProfiles.length === 0) && (
              <form
                onSubmit={handleQuickAddPerson}
                className="flex items-center gap-2 p-2.5 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C]"
              >
                <input
                  type="text"
                  value={newPersonName}
                  onChange={(e) => setNewPersonName(e.target.value)}
                  maxLength={LIMITS.PROFILE_NAME_MAX}
                  placeholder="Name (e.g. Sarah)"
                  className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                />
                <button
                  type="submit"
                  disabled={savingPerson || !newPersonName.trim()}
                  className="min-h-[36px] px-3 rounded-lg text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:text-brand-950 disabled:opacity-50"
                >
                  {savingPerson ? 'Adding…' : 'Add'}
                </button>
              </form>
            )}

            {savedConfig?.lastUpdatedStamp && (
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                Last synced version for {selectedProfile?.name || 'selected member'}:{' '}
                <span className="font-medium text-stone-700 dark:text-stone-200">
                  {savedConfig.lastUpdatedStamp}
                </span>
              </p>
            )}
          </section>

          {/* 2. Editable Default Shift Hours */}
          <section className="rounded-2xl border border-[#E6DFCC] dark:border-[#283A5C] bg-[#FDFBF5]/70 dark:bg-[#111A2B]/70 overflow-hidden">
            <button
              type="button"
              onClick={() => setHoursOpen((v) => !v)}
              aria-expanded={hoursOpen}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F4EFE0]/60 dark:hover:bg-[#1C2A45]/50 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>Default shift hours</span>
                </div>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums truncate mt-0.5">
                  LD {defaults.LD.startTime}–{defaults.LD.endTime} · TW {defaults.TW.startTime}–
                  {defaults.TW.endTime} · N {defaults.N.startTime}–{defaults.N.endTime} · D{' '}
                  {defaults.D.durationMinutes / 60}h
                </p>
              </div>
              {hoursOpen ? (
                <ChevronUp className="w-4 h-4 text-stone-500 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-stone-500 shrink-0" />
              )}
            </button>

            {hoursOpen && (
              <div className="px-4 pb-4 pt-2 border-t border-[#ECE6D6] dark:border-[#223250] space-y-3">
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Printed times on the rota (like <span className="font-semibold">D 09:00</span> or{' '}
                  <span className="font-semibold">TW 07:00</span>) automatically override the default start time.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(['LD', 'TW', 'N'] as const).map((code) => {
                    const cfg = defaults[code];
                    return (
                      <div
                        key={code}
                        className="p-2.5 rounded-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-stone-900 dark:text-stone-100">
                            {code} · {cfg.label}
                          </span>
                          {cfg.endTime <= cfg.startTime && (
                            <span className="text-[11px] text-indigo-700 dark:text-indigo-300">
                              Overnight
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <input
                            type="time"
                            aria-label={`${code} start time`}
                            value={cfg.startTime}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (!PATTERNS.TIME.test(val)) return;
                              handleUpdateDefaults((prev) => ({
                                ...prev,
                                [code]: {
                                  ...prev[code],
                                  startTime: val,
                                  overnight: prev[code].endTime <= val,
                                },
                              }));
                            }}
                            className="flex-1 min-w-0 px-2 py-1.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                          />
                          <span className="text-stone-400">to</span>
                          <input
                            type="time"
                            aria-label={`${code} end time`}
                            value={cfg.endTime}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (!PATTERNS.TIME.test(val)) return;
                              handleUpdateDefaults((prev) => ({
                                ...prev,
                                [code]: {
                                  ...prev[code],
                                  endTime: val,
                                  overnight: val <= prev[code].startTime,
                                },
                              }));
                            }}
                            className="flex-1 min-w-0 px-2 py-1.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                          />
                        </div>
                      </div>
                    );
                  })}

                  <div className="p-2.5 rounded-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-stone-900 dark:text-stone-100">
                        D · Day shift (timed)
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <input
                        type="time"
                        aria-label="Fallback D start time"
                        title="Fallback start time if D has no time printed"
                        value={defaults.D.defaultStartTime}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!PATTERNS.TIME.test(val)) return;
                          handleUpdateDefaults((prev) => ({
                            ...prev,
                            D: { ...prev.D, defaultStartTime: val },
                          }));
                        }}
                        className="flex-1 min-w-0 px-2 py-1.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                      />
                      <select
                        aria-label="D shift duration"
                        value={defaults.D.durationMinutes}
                        onChange={(e) => {
                          const mins = Number(e.target.value);
                          handleUpdateDefaults((prev) => ({
                            ...prev,
                            D: { ...prev.D, durationMinutes: mins },
                          }));
                        }}
                        className="flex-1 min-w-0 px-2 py-1.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                      >
                        {DURATION_OPTIONS.map((opt) => (
                          <option key={opt.minutes} value={opt.minutes}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleUpdateDefaults(() => cloneWorkShiftDefaults(DEFAULT_WORK_SHIFT_HOURS))
                    }
                    className="text-xs text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200 underline"
                  >
                    Reset defaults
                  </button>
                  {selectedProfileId && (
                    <button
                      type="button"
                      disabled={savingDefaultsOnly}
                      onClick={() => void handleSaveDefaultsOnly()}
                      className="min-h-[34px] px-3 rounded-lg text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] text-stone-700 dark:text-stone-200"
                    >
                      {savingDefaultsOnly ? 'Saving…' : 'Save hours only'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 3. Screenshot Uploader */}
          <section className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void handleFilesSelected(e.dataTransfer.files);
              }}
              className="w-full min-h-[104px] p-4 rounded-2xl border-2 border-dashed border-[#DAD1BA] dark:border-[#33486E] bg-[#FDFBF5] dark:bg-[#111A2B] hover:border-brand-600 dark:hover:border-gold-400 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]/60 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
            >
              <ImagePlus className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
              <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                Upload or paste rota screenshot{pages.length > 0 ? ' (add another month)' : ''}
              </span>
              <span className="text-xs text-stone-500 dark:text-stone-400">
                PNG, JPG, or WebP · Smart AI reader with automatic offline backup · Highlights ★ changes
              </span>
            </button>

            {isNativePlatform() && pages.length < 5 && (
              <button
                type="button"
                onClick={async () => {
                  setError('');
                  try {
                    const file = await captureNativePhotoFile('work-rota');
                    if (file) {
                      void triggerHaptic('light');
                      await handleFilesSelected([file]);
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Could not capture rota photo.');
                  }
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-500 text-white dark:text-brand-950 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Camera className="w-4 h-4" />
                Take photo of printed rota
              </button>
            )}

            {pages.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {pages.map((pg) => (
                  <div
                    key={pg.id}
                    className="p-2.5 rounded-xl border border-[#E6DFCC] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center gap-3"
                  >
                    <img
                      src={pg.previewUrl}
                      alt={pg.fileName}
                      className="w-12 h-14 object-cover rounded-lg border border-[#E6DFCC] dark:border-[#283A5C] shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {pg.result?.monthLabel || pg.fileName}
                      </p>
                      {pg.status === 'queued' && (
                        <p className="text-xs text-stone-500 dark:text-stone-400 inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" />
                          Queued to scan…
                        </p>
                      )}
                      {pg.status === 'scanning' && (
                        <p className="text-xs text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span className="truncate">{pg.statusText || 'Reading shifts…'}</span>
                        </p>
                      )}
                      {pg.status === 'ready' && pg.result && (
                        <div className="space-y-1">
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                            {pg.result.entries.length}{' '}
                            {pg.result.entries.length === 1 ? 'date' : 'dates'} read ·{' '}
                            {pg.scanMode === 'ai' ? 'Smart AI' : 'Offline backup'}
                            {pg.result.lastUpdatedStamp
                              ? ` · Updated ${pg.result.lastUpdatedStamp}`
                              : ''}
                          </p>
                          {pg.scanMode !== 'ai' && (
                            <button
                              type="button"
                              onClick={() => void handleAiRetryPage(pg)}
                              className="text-[11px] font-medium text-brand-700 dark:text-gold-400 hover:underline"
                            >
                              Retry with smart AI
                            </button>
                          )}
                        </div>
                      )}
                      {pg.status === 'error' && (
                        <div className="space-y-1">
                          <p className="text-[11px] text-rose-700 dark:text-rose-300 line-clamp-2">
                            {pg.errorMessage}
                          </p>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => handleRetryPage(pg)}
                              className="text-[11px] font-semibold text-brand-700 dark:text-gold-400 hover:underline"
                            >
                              Retry scan
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleOfflineScanPage(pg)}
                              className="text-[11px] font-medium text-stone-600 dark:text-stone-300 hover:underline"
                            >
                              Try offline only
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {pg.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => handleRetryPage(pg)}
                          aria-label="Retry scan"
                          className="p-1.5 rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemovePage(pg.id)}
                        aria-label="Remove screenshot"
                        className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 4. Version Diff Review Table */}
          {diffItems.length > 0 && (
            <section className="space-y-3">
              {/* Version & Summary line */}
              <div className="p-3.5 rounded-2xl border border-[#E6DFCC] dark:border-[#283A5C] bg-[#FDFBF5] dark:bg-[#111A2B] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                    {monthLabels.length > 0 ? monthLabels.join(' · ') : 'Scanned rota'}
                    {lastUpdatedStamp ? ` · Updated ${lastUpdatedStamp}` : ''}
                  </div>
                  <div className="text-xs text-stone-600 dark:text-stone-300 tabular-nums">
                    {summaryCounts.newCount > 0 && (
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {summaryCounts.newCount} new
                      </span>
                    )}
                    {summaryCounts.newCount > 0 &&
                      (summaryCounts.starredCount > 0 ||
                        summaryCounts.changedCount > 0 ||
                        summaryCounts.unchangedCount > 0) &&
                      ' · '}
                    {summaryCounts.starredCount > 0 && (
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        {summaryCounts.starredCount} starred ★
                      </span>
                    )}
                    {summaryCounts.starredCount > 0 &&
                      (summaryCounts.changedCount > 0 || summaryCounts.unchangedCount > 0) &&
                      ' · '}
                    {summaryCounts.changedCount > 0 && (
                      <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                        {summaryCounts.changedCount} changed
                      </span>
                    )}
                    {summaryCounts.changedCount > 0 && summaryCounts.unchangedCount > 0 && ' · '}
                    {summaryCounts.unchangedCount > 0 && (
                      <span className="text-stone-500 dark:text-stone-400">
                        {summaryCounts.unchangedCount} unchanged
                      </span>
                    )}
                  </div>
                </div>

                {confidenceNotes.length > 0 && (
                  <p className="text-xs text-stone-600 dark:text-stone-300">
                    {confidenceNotes.join(' ')}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-xs">
                    {(
                      [
                        {
                          id: 'changes',
                          label: `Updates & New (${summaryCounts.newCount + summaryCounts.starredCount + summaryCounts.changedCount})`,
                        },
                        {
                          id: 'starred',
                          label: `Starred ★ (${summaryCounts.starredCount})`,
                        },
                        {
                          id: 'all',
                          label: `All (${summaryCounts.total})`,
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap tabular-nums ${
                          filterTab === tab.id
                            ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                            : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => toggleAllVisible(true)}
                      className="font-medium text-brand-700 dark:text-gold-400 hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAllVisible(false)}
                      className="font-medium text-stone-500 dark:text-stone-400 hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </div>

              {visibleDiffItems.length === 0 ? (
                <div className="p-6 text-center rounded-2xl border border-[#ECE6D6] dark:border-[#223250] text-xs sm:text-sm text-stone-500 dark:text-stone-400">
                  {filterTab === 'changes'
                    ? 'Every scanned date already matches your saved rota. Switch to All to inspect or edit individual days.'
                    : 'No starred ★ update markers in this batch.'}
                </div>
              ) : (
                <div className="rounded-2xl border border-[#E6DFCC] dark:border-[#283A5C] divide-y divide-[#ECE6D6] dark:divide-[#223250] overflow-hidden">
                  {visibleDiffItems.map((item) => {
                    const isDO = item.code === 'DO';
                    return (
                      <div
                        key={item.date}
                        className={`px-3.5 py-3 flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 ${
                          item.status === 'unchanged' && !item.selected
                            ? 'bg-[#FDFBF5]/50 dark:bg-[#111A2B]/50 opacity-80'
                            : 'bg-white dark:bg-[#152036]'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={() => toggleItemSelected(item.date)}
                            aria-label={`Apply shift on ${formatShortDate(item.date)}`}
                            className="mt-1 w-4 h-4 rounded accent-brand-700 dark:accent-gold-400 shrink-0"
                          />

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm">
                              <span className="font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                                {formatWeekdayShort(item.date)}
                              </span>
                              <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
                                ·
                              </span>
                              {item.status === 'updated_star' && (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 shrink-0" />
                                  Updated
                                </span>
                              )}
                              {item.status === 'new' && (
                                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                  New
                                </span>
                              )}
                              {item.status === 'changed' && (
                                <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                                  Changed
                                </span>
                              )}
                              {item.status === 'unchanged' && (
                                <span className="text-xs text-stone-500 dark:text-stone-400">
                                  Matches saved
                                </span>
                              )}
                              {item.overnight && !isDO && (
                                <span className="text-[11px] text-indigo-700 dark:text-indigo-300">
                                  · Overnight
                                </span>
                              )}
                            </div>

                            {item.previousSummary && (
                              <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                                Was: <span className="line-through">{item.previousSummary}</span>
                                {' → '}
                                <span className="font-medium text-stone-700 dark:text-stone-200">
                                  {isDO ? 'Day off (DO)' : `${item.rawLabel} (${item.startTime}–${item.endTime})`}
                                </span>
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Inline code & time editors */}
                        <div className="flex flex-wrap items-center gap-2 pl-6.5 sm:pl-0 min-w-0 sm:shrink-0">
                          <select
                            aria-label={`Shift code for ${item.date}`}
                            value={item.code}
                            onChange={(e) =>
                              handleChangeItemCode(item.date, e.target.value as WorkShiftCode)
                            }
                            className={`min-w-0 max-w-full px-2 py-1.5 text-xs font-semibold rounded-lg border ${
                              isDO
                                ? 'bg-stone-100 dark:bg-[#1C2A45] border-[#DAD1BA] dark:border-[#33486E] text-stone-600 dark:text-stone-300'
                                : 'bg-[#FDFBF5] dark:bg-[#111A2B] border-[#DAD1BA] dark:border-[#33486E] text-stone-900 dark:text-stone-100'
                            }`}
                          >
                            {WORK_SHIFT_CODES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>

                          {isDO ? (
                            <span className="text-xs text-stone-500 dark:text-stone-400 min-w-[144px]">
                              All day · Day off
                            </span>
                          ) : (
                            <div className="flex items-center gap-1 text-xs">
                              <input
                                type="time"
                                aria-label={`Start time for ${item.date}`}
                                value={item.startTime}
                                onChange={(e) =>
                                  handleChangeItemTime(item.date, 'startTime', e.target.value)
                                }
                                className="px-1.5 py-1 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                              />
                              <span className="text-stone-400">–</span>
                              <input
                                type="time"
                                aria-label={`End time for ${item.date}`}
                                value={item.endTime}
                                onChange={(e) =>
                                  handleChangeItemTime(item.date, 'endTime', e.target.value)
                                }
                                className="px-1.5 py-1 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg tabular-nums text-stone-900 dark:text-stone-100"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Optional dropped/cancelled shifts cleanup */}
              {droppedEvents.length > 0 && (
                <div className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/25 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Previously imported dates that are blank in this screenshot ({droppedEvents.length})
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Tick any date below if that shift was cancelled and should be removed from your calendar:
                  </p>
                  <div className="space-y-1.5">
                    {droppedEvents.map((d) => (
                      <label
                        key={d.event.id}
                        className="flex items-center gap-2 text-xs text-stone-800 dark:text-stone-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={d.selectedToRemove}
                          onChange={() =>
                            setDroppedEvents((prev) =>
                              prev.map((x) =>
                                x.event.id === d.event.id
                                  ? { ...x, selectedToRemove: !x.selectedToRemove }
                                  : x
                              )
                            )
                          }
                          className="w-4 h-4 rounded accent-amber-700"
                        />
                        <span className="tabular-nums font-medium">
                          {formatWeekdayShort(d.event.startDate)}
                        </span>
                        <span className="text-stone-500 dark:text-stone-400">
                          — {d.event.title}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 pt-3.5 pb-[max(0.875rem,var(--safe-bottom))] border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] transition-colors"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={
              applying ||
              isScanning ||
              !selectedProfileId ||
              (diffItems.length === 0 && !savedConfig)
            }
            onClick={() => void handleApply()}
            className="min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 disabled:opacity-50 inline-flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            {applying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Applying…
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                {summaryCounts.selectedCount + removedSelectedCount > 0
                  ? `Apply ${summaryCounts.selectedCount + removedSelectedCount} ${
                      summaryCounts.selectedCount + removedSelectedCount === 1
                        ? 'update'
                        : 'updates'
                    }`
                  : 'Done'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
