import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { MEMBER_COLORS } from '../data/categories';
import { formatFirestoreUserError } from '../lib/firebase';
import { captureNativePhotoFile, isNativePlatform, triggerHaptic } from '../lib/nativePlatform';
import { MemberAvatar, formatShortMemberName } from './MemberAvatar';
import { useBackNavigation } from '../hooks/useBackNavigation';
import {
  LIMITS,
  type FamilyProfile,
  type MemberColor,
  type MemberColorPreset,
  type SchoolTimetable,
  type TimetableDayNumber,
  type TimetableLesson,
  type TimetableLessonKind,
  type TimetableRotation,
  type TimetableScanResult,
  type TimetableWeekCode,
  type TimetableWeekStyle,
} from '../types';
import { formatShortDate, getTodayISO, makeSafeId } from '../utils/dateUtils';
import { resolveApiUrl } from '../utils/apiClient';
import {
  describeNetworkError,
  fetchWithTimeout,
  isNavigatorOffline,
} from '../utils/fetchUtils';
import {
  deduplicateTimetableLessons,
  formatDayName,
  formatWeekLabel,
  getMondayOfWeekISO,
  getTimetableCoverage,
  LESSON_KIND_LABELS,
  mergeTimetableLessons,
  parsePastedTimetableText,
  prepareTimetableScreenshotForScan,
  resolveActiveTimetableWeek,
  sanitizeTimetableLessonsList,
  sortTimetableLessons,
  TIMETABLE_DAYS,
  type TimetableMergeMode,
} from '../utils/timetableUtils';

interface TimetableImportModalProps {
  open: boolean;
  initialChildId?: string;
  initialMode?: 'scan' | 'manual';
  existingTimetables: SchoolTimetable[];
  onClose: () => void;
  onSaved: (childId: string) => void;
}

interface QueuedScreenshot {
  id: string;
  file: File;
  name: string;
  previewUrl: string;
  weekHint: 'auto' | 'A' | 'B' | 'both';
  dayHint: 0 | TimetableDayNumber;
  status: 'queued' | 'reading' | 'done' | 'error';
  error?: string;
  extractedCount?: number;
}

const COLOR_CYCLE: MemberColorPreset[] = [
  'blue',
  'emerald',
  'rose',
  'amber',
  'violet',
  'cyan',
  'orange',
  'slate',
];

const MAX_SCREENSHOTS = 5;

export function TimetableImportModal({
  open,
  initialChildId,
  initialMode = 'scan',
  existingTimetables,
  onClose,
  onSaved,
}: TimetableImportModalProps) {
  const { profiles, events, addProfile, addTimetable, updateTimetable, showToast } = useFamily();
  const fileInputRef = useRef<HTMLInputElement>(null);

  useBackNavigation({ isOpen: open, onClose, modalKey: 'timetable-import' });

  const childProfiles = useMemo(() => {
    const kids = profiles.filter((p) => p.role === 'child');
    const others = profiles.filter((p) => p.role !== 'child' && p.role !== 'pet');
    return [...kids, ...others];
  }, [profiles]);

  const [step, setStep] = useState<'setup' | 'review'>('setup');
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [addingChild, setAddingChild] = useState(false);
  const [newChildName, setNewChildName] = useState('');
  const [newChildColor, setNewChildColor] = useState<MemberColor>('blue');
  const [creatingChild, setCreatingChild] = useState(false);

  const [label, setLabel] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [rotation, setRotation] = useState<TimetableRotation>('two_week');
  const [weekStyle, setWeekStyle] = useState<TimetableWeekStyle>('AB');
  const [thisWeekCode, setThisWeekCode] = useState<TimetableWeekCode>('A');
  const [skipHolidayWeeks, setSkipHolidayWeeks] = useState(true);
  const [showOnMyDay, setShowOnMyDay] = useState(true);

  const [screenshots, setScreenshots] = useState<QueuedScreenshot[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanningText, setScanningText] = useState('');
  const [scanError, setScanError] = useState('');
  const [scanUsedAi, setScanUsedAi] = useState(false);
  const [confidenceNotes, setConfidenceNotes] = useState<string[]>([]);
  const [studentHint, setStudentHint] = useState('');
  const [matchedDates, setMatchedDates] = useState<
    Array<{ date: string; day: TimetableDayNumber; week?: TimetableWeekCode }>
  >([]);
  const [dedupedCount, setDedupedCount] = useState(0);

  const [draftLessons, setDraftLessons] = useState<TimetableLesson[]>([]);
  const [reviewWeek, setReviewWeek] = useState<TimetableWeekCode>('A');
  const [reviewDay, setReviewDay] = useState<'all' | TimetableDayNumber>('all');
  const [includeBreaks, setIncludeBreaks] = useState(true);
  const [importOrigin, setImportOrigin] = useState<'scan' | 'paste' | 'manual'>(
    initialMode === 'manual' ? 'manual' : 'scan'
  );
  const [mergeMode, setMergeMode] = useState<TimetableMergeMode>('replace_days');
  const [saving, setSaving] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedText, setPastedText] = useState('');

  const existingForChild = useMemo(
    () => existingTimetables.find((t) => t.childId === selectedChildId) || null,
    [existingTimetables, selectedChildId]
  );

  const selectedChild: FamilyProfile | null = useMemo(
    () => profiles.find((p) => p.id === selectedChildId) || null,
    [profiles, selectedChildId]
  );

  const screenshotsRef = useRef<QueuedScreenshot[]>(screenshots);
  screenshotsRef.current = screenshots;
  const openRef = useRef(open);
  openRef.current = open;
  const mountedRef = useRef(true);
  const scanSessionRef = useRef(0);
  const scanAbortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scanSessionRef.current += 1;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      screenshotsRef.current.forEach((s) => {
        if (s.previewUrl.startsWith('blob:')) URL.revokeObjectURL(s.previewUrl);
      });
    };
  }, []);

  // Sync defaults when opening
  useEffect(() => {
    if (!open) {
      scanSessionRef.current += 1;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      return;
    }
    const defaultChild =
      (initialChildId && profiles.some((p) => p.id === initialChildId) && initialChildId) ||
      childProfiles[0]?.id ||
      '';
    setSelectedChildId(defaultChild);
    setAddingChild(childProfiles.length === 0);
    setNewChildName('');
    setNewChildColor(COLOR_CYCLE[profiles.length % COLOR_CYCLE.length]);

    const existing = existingTimetables.find((t) => t.childId === defaultChild) || null;
    setLabel(existing?.label || '');
    setSchoolName(existing?.schoolName || '');
    setRotation(existing?.rotation || 'two_week');
    setWeekStyle(existing?.weekStyle || 'AB');
    setThisWeekCode(existing?.anchorWeek || 'A');
    setSkipHolidayWeeks(existing?.skipHolidayWeeks ?? true);
    setShowOnMyDay(existing?.showOnMyDay ?? true);

    screenshotsRef.current.forEach((s) => {
      if (s.previewUrl.startsWith('blob:')) URL.revokeObjectURL(s.previewUrl);
    });
    setScreenshots([]);
    setScanning(false);
    setScanError('');
    setScanUsedAi(false);
    setConfidenceNotes([]);
    setStudentHint('');
    setMatchedDates([]);
    setDedupedCount(0);
    setIncludeBreaks(true);
    setReviewWeek('A');
    setReviewDay('all');
    setImportOrigin(initialMode === 'manual' ? 'manual' : 'scan');
    setMergeMode('replace_days');
    setPasteOpen(false);
    setPastedText('');

    if (initialMode === 'manual') {
      setDraftLessons(existing?.lessons ? [...existing.lessons] : []);
      setStep('review');
    } else {
      setDraftLessons([]);
      setStep('setup');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialChildId, initialMode]);

  // Pre-fill existing child metadata when switching selected child on setup step
  const handleSelectChild = (cid: string) => {
    setSelectedChildId(cid);
    const existing = existingTimetables.find((t) => t.childId === cid) || null;
    if (existing) {
      setLabel(existing.label);
      setSchoolName(existing.schoolName);
      setRotation(existing.rotation);
      setWeekStyle(existing.weekStyle);
      setThisWeekCode(existing.anchorWeek);
      setSkipHolidayWeeks(existing.skipHolidayWeeks);
      setShowOnMyDay(existing.showOnMyDay);
    } else {
      setLabel('');
      setSchoolName('');
    }
  };

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !scanning && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, scanning, saving, onClose]);

  const visibleDraftLessons = useMemo(() => {
    return draftLessons.filter((l) => {
      if (!includeBreaks && l.kind === 'break') return false;
      if (rotation === 'two_week' && l.week !== reviewWeek) return false;
      if (reviewDay !== 'all' && l.day !== reviewDay) return false;
      return true;
    });
  }, [draftLessons, includeBreaks, rotation, reviewWeek, reviewDay]);

  const sortedVisibleDraftLessons = useMemo(
    () => sortTimetableLessons(visibleDraftLessons),
    [visibleDraftLessons]
  );

  const previewCoverage = useMemo(() => {
    const incomingFiltered = includeBreaks
      ? draftLessons
      : draftLessons.filter((l) => l.kind !== 'break');
    const previewLessons =
      existingForChild && importOrigin !== 'manual'
        ? mergeTimetableLessons(existingForChild.lessons, incomingFiltered, mergeMode, rotation)
        : incomingFiltered;
    return getTimetableCoverage(previewLessons, rotation);
  }, [draftLessons, includeBreaks, existingForChild, importOrigin, mergeMode, rotation]);

  if (!open) return null;

  const pickSmartMergeMode = (
    incoming: TimetableLesson[],
    rot: TimetableRotation,
    hasSingleDayHint = false
  ): TimetableMergeMode => {
    if (hasSingleDayHint) return 'replace_days';
    const daysByWeek = new Map<TimetableWeekCode, Set<TimetableDayNumber>>();
    for (const l of incoming) {
      const wk: TimetableWeekCode = rot === 'single' ? 'A' : l.week;
      let set = daysByWeek.get(wk);
      if (!set) {
        set = new Set<TimetableDayNumber>();
        daysByWeek.set(wk, set);
      }
      set.add(l.day);
    }
    for (const daySet of daysByWeek.values()) {
      if (daySet.size > 0 && daySet.size < 5) {
        return 'replace_days';
      }
    }
    return 'replace_weeks';
  };

  const handleCreateChildInline = async () => {
    const trimmed = newChildName.trim();
    if (!trimmed || creatingChild) return;
    setCreatingChild(true);
    try {
      const createdId = await addProfile({
        name: trimmed.slice(0, LIMITS.PROFILE_NAME_MAX),
        role: 'child',
        color: newChildColor,
        birthYear: null,
        birthDate: '',
      });
      if (createdId) {
        setSelectedChildId(createdId);
      }
      setNewChildName('');
      setAddingChild(false);
    } catch {
      showToast('Could not add child profile. Please try again.', 'error');
    } finally {
      setCreatingChild(false);
    }
  };

  const handleFilesSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setScanError('');
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const remaining = Math.max(0, MAX_SCREENSHOTS - screenshots.length);
    const slice = Array.from(files).slice(0, remaining);

    const added: QueuedScreenshot[] = [];
    for (const file of slice) {
      if (!allowed.has(file.type)) {
        setScanError('Please pick PNG, JPG, or WebP screenshots (PDFs are not supported here).');
        continue;
      }
      if (file.size === 0) {
        setScanError('One of the selected images is empty. Please choose another screenshot.');
        continue;
      }
      if (file.size > 20 * 1024 * 1024) {
        setScanError('Screenshot is larger than 20 MB. Please choose a smaller image.');
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      const nextIdx = screenshots.length + added.length;
      const defaultWeekHint: 'auto' | 'A' | 'B' | 'both' =
        rotation === 'single' ? 'A' : nextIdx === 1 && screenshots.length === 1 && screenshots[0].weekHint === 'A' ? 'B' : 'auto';
      added.push({
        id: makeSafeId('shot'),
        file,
        name: file.name,
        previewUrl,
        weekHint: defaultWeekHint,
        dayHint: 0,
        status: 'queued',
      });
    }
    if (added.length > 0) {
      setScreenshots((prev) => [...prev, ...added]);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeScreenshot = (id: string) => {
    setScreenshots((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((s) => s.id !== id);
    });
  };

  const runScreenshotPipeline = async (mode: 'offline' | 'ai') => {
    if (!selectedChildId) {
      setScanError('Please select or add which child this timetable belongs to first.');
      return;
    }
    if (screenshots.length === 0) {
      setScanError('Add at least one SIMS ID screenshot, or tap "Enter manually instead".');
      return;
    }

    const sessionId = ++scanSessionRef.current;
    scanAbortRef.current?.abort();
    const abortController = new AbortController();
    scanAbortRef.current = abortController;
    const isCancelled = () =>
      !mountedRef.current || !openRef.current || scanSessionRef.current !== sessionId;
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

    setScanning(true);
    setScanningText('');
    setScanError('');
    setMatchedDates([]);
    setDedupedCount(0);
    setScanUsedAi(mode === 'ai');

    const collectedLessons: TimetableLesson[] = [];
    const notes: string[] = [];
    const anchorMonday = getMondayOfWeekISO(getTodayISO());
    const matchedMap = new Map<
      string,
      { date: string; day: TimetableDayNumber; week?: TimetableWeekCode }
    >();
    const resolveWeekForDate = (isoDate: string): TimetableWeekCode =>
      resolveActiveTimetableWeek(
        {
          rotation: 'two_week',
          anchorMonday,
          anchorWeek: thisWeekCode,
          skipHolidayWeeks,
          childId: selectedChildId,
        },
        isoDate,
        events
      );
    let detectedRot: TimetableRotation | null = null;
    let detectedStyle: TimetableWeekStyle | null = null;
    let firstStudentHint = '';
    let firstLabelHint = '';
    let firstSchoolHint = '';
    let anySuccess = false;
    let lastError = '';

    const retryDelaysMs = [1600];
    const maxAttempts = retryDelaysMs.length + 1;
    let usedAiForAny = false;
    let fellBackOfflineCount = 0;

    for (let i = 0; i < screenshots.length; i++) {
      if (isCancelled()) return;
      const shot = screenshots[i];
      const prefix =
        screenshots.length > 1 ? `(${i + 1}/${screenshots.length}) ` : '';
      setScanningText(
        mode === 'ai'
          ? `${prefix}Reading screenshot with smart AI…`
          : `${prefix}Reading screenshot offline…`
      );
      setScreenshots((prev) =>
        prev.map((s) => (s.id === shot.id ? { ...s, status: 'reading', error: undefined } : s))
      );

      const runOfflineFallbackForShot = async (): Promise<TimetableScanResult | null> => {
        try {
          const { scanTimetableOffline } = await import('../utils/offlineOcr');
          const offlineExt = await scanTimetableOffline(
            shot.file,
            {
              rotation,
              weekHint: shot.weekHint === 'both' ? 'auto' : shot.weekHint,
              weekStyle,
              dayHint: shot.dayHint !== 0 ? shot.dayHint : 'auto',
              referenceDate: getTodayISO(),
            },
            (info) => {
              if (isCancelled()) return;
              const pct = Math.max(0, Math.min(100, Math.round(info.progress * 100)));
              setScanningText(
                pct > 0
                  ? `${prefix}Offline backup · ${info.status} (${pct}%)…`
                  : `${prefix}Offline backup · ${info.status}…`
              );
            }
          );
          if (isCancelled()) return null;
          return offlineExt.lessons && offlineExt.lessons.length > 0 ? offlineExt : null;
        } catch {
          return null;
        }
      };

      try {
        let extracted: TimetableScanResult | null = null;

        if (mode === 'offline') {
          extracted = await runOfflineFallbackForShot();
          if (isCancelled()) return;
          if (!extracted) {
            lastError =
              'Offline reader could not recognise lessons cleanly in that screenshot. Try smart AI scan or Paste text.';
            setScreenshots((prev) =>
              prev.map((s) =>
                s.id === shot.id ? { ...s, status: 'error', error: '0 lessons found offline' } : s
              )
            );
            continue;
          }
        } else {
          let aiFailedReason = '';
          if (isNavigatorOffline()) {
            aiFailedReason = 'Offline — used on-device reader';
          } else {
            try {
              const prepared = await prepareTimetableScreenshotForScan(shot.file);
              if (isCancelled()) return;
              let res: globalThis.Response | null = null;
              let payload: {
                ok?: boolean;
                error?: string;
                extracted?: TimetableScanResult;
              } = {};

              for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                if (isCancelled()) return;
                aiFailedReason = '';
                payload = {};
                try {
                  res = await fetchWithTimeout(
                    resolveApiUrl('/api/scan-timetable'),
                    {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                      },
                      body: JSON.stringify({
                        mimeType: prepared.mimeType,
                        dataBase64: prepared.dataBase64,
                        hintRotation: rotation,
                        hintWeek: shot.weekHint,
                        hintWeekStyle: weekStyle,
                        hintDay: shot.dayHint,
                        referenceDate: getTodayISO(),
                      }),
                    },
                    55_000,
                    abortController.signal
                  );
                  if (isCancelled()) return;

                  const contentType = (res.headers.get('content-type') || '').toLowerCase();
                  if (contentType.includes('application/json')) {
                    payload = (await res.json().catch(() => ({}))) as {
                      ok?: boolean;
                      error?: string;
                      extracted?: TimetableScanResult;
                    };
                  } else {
                    const textSample = (await res.text().catch(() => '')).trim();
                    aiFailedReason = textSample.startsWith('<')
                      ? 'Smart AI scan endpoint was temporarily unreachable'
                      : `Unexpected AI response (HTTP ${res.status})`;
                  }

                  if (res.ok && payload.ok && payload.extracted?.lessons?.length) {
                    break;
                  }

                  const isRetryable =
                    res.status === 429 ||
                    res.status === 503 ||
                    res.status === 504 ||
                    !contentType.includes('application/json');
                  if (isRetryable && attempt < maxAttempts) {
                    setScanningText(
                      res.status === 429
                        ? `${prefix}AI busy — retrying (${attempt}/${retryDelaysMs.length})…`
                        : `${prefix}Retrying smart AI scan (${attempt}/${retryDelaysMs.length})…`
                    );
                    await sleepInterruptible(retryDelaysMs[attempt - 1]);
                    if (isCancelled()) return;
                    continue;
                  }
                  break;
                } catch (netErr) {
                  if (
                    isCancelled() ||
                    (abortController.signal.aborted &&
                      netErr instanceof DOMException &&
                      netErr.name === 'AbortError')
                  ) {
                    return;
                  }
                  if (!isNavigatorOffline() && attempt < maxAttempts) {
                    setScanningText(`${prefix}Reconnecting to AI scan…`);
                    await sleepInterruptible(retryDelaysMs[attempt - 1]);
                    if (isCancelled()) return;
                    continue;
                  }
                  aiFailedReason = describeNetworkError(netErr, 'Network error');
                }
              }

              if (res && res.ok && payload.ok && payload.extracted?.lessons?.length) {
                extracted = payload.extracted;
                usedAiForAny = true;
              } else {
                aiFailedReason =
                  aiFailedReason ||
                  payload.error ||
                  (res?.ok
                    ? 'Smart AI scan returned no lessons for that image'
                    : `AI scan unavailable (HTTP ${res?.status ?? 503})`);
              }
            } catch (prepErr) {
              if (isCancelled()) return;
              aiFailedReason = prepErr instanceof Error ? prepErr.message : 'AI scan unavailable';
            }
          }

          // Automatic per-screenshot offline backup whenever AI scan could not extract lessons
          if (!extracted) {
            setScanningText(`${prefix}Using offline backup reader…`);
            const fallbackExt = await runOfflineFallbackForShot();
            if (fallbackExt) {
              extracted = fallbackExt;
              fellBackOfflineCount += 1;
              notes.push(
                screenshots.length > 1
                  ? `Screenshot ${i + 1} used offline backup reader (${aiFailedReason}) — check times and rooms below.`
                  : `Used offline backup reader (${aiFailedReason}) — double-check times and rooms below.`
              );
            } else {
              lastError = aiFailedReason || 'Could not read lessons from that screenshot.';
              setScreenshots((prev) =>
                prev.map((s) =>
                  s.id === shot.id ? { ...s, status: 'error', error: lastError } : s
                )
              );
              continue;
            }
          }
        }

        const ext = extracted;
        anySuccess = true;
        if (ext.detectedRotation === 'two_week') detectedRot = 'two_week';
        if (ext.detectedWeekStyle === '12' || ext.detectedWeekStyle === 'AB') {
          detectedStyle = ext.detectedWeekStyle;
        }
        if (ext.studentNameHint && !firstStudentHint) firstStudentHint = ext.studentNameHint;
        if (ext.labelHint && !firstLabelHint) firstLabelHint = ext.labelHint;
        if (ext.schoolNameHint && !firstSchoolHint) firstSchoolHint = ext.schoolNameHint;
        if (ext.confidenceNote) notes.push(ext.confidenceNote);

        const useTwoWeek = rotation === 'two_week' || detectedRot === 'two_week';

        if (Array.isArray(ext.matchedDates)) {
          for (const md of ext.matchedDates) {
            if (!md?.date) continue;
            const inferredWeek: TimetableWeekCode | undefined = useTwoWeek
              ? shot.weekHint === 'A' || shot.weekHint === 'B'
                ? shot.weekHint
                : resolveWeekForDate(md.date)
              : undefined;
            if (!matchedMap.has(md.date)) {
              matchedMap.set(md.date, {
                date: md.date,
                day: md.day,
                week: inferredWeek,
              });
            }
          }
        }

        const freshLessons: TimetableLesson[] = ext.lessons.map((l) => {
          const { sourceDate, ...restLesson } = l;
          let resolvedWeek: TimetableWeekCode = restLesson.week;
          if (!useTwoWeek) {
            resolvedWeek = 'A';
          } else if (shot.weekHint === 'A' || shot.weekHint === 'B') {
            resolvedWeek = shot.weekHint;
          } else if (shot.weekHint === 'auto' && sourceDate) {
            resolvedWeek = resolveWeekForDate(sourceDate);
          }

          if (sourceDate) {
            matchedMap.set(sourceDate, {
              date: sourceDate,
              day: restLesson.day,
              week: useTwoWeek ? resolvedWeek : undefined,
            });
          }

          return {
            ...restLesson,
            id: makeSafeId('lsn'),
            week: resolvedWeek,
            room: restLesson.room.trim(),
          };
        });
        collectedLessons.push(...freshLessons);

        setScreenshots((prev) =>
          prev.map((s) =>
            s.id === shot.id
              ? { ...s, status: 'done', extractedCount: freshLessons.length }
              : s
          )
        );
        if (mode === 'ai' && i < screenshots.length - 1) {
          await sleepInterruptible(450);
          if (isCancelled()) return;
        }
      } catch (err) {
        if (isCancelled()) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not read screenshot. Please try again.';
        lastError = msg;
        setScreenshots((prev) =>
          prev.map((s) => (s.id === shot.id ? { ...s, status: 'error', error: msg } : s))
        );
      }
    }

    if (isCancelled()) return;
    if (scanAbortRef.current === abortController) {
      scanAbortRef.current = null;
    }
    setScanning(false);
    setScanningText('');
    setScanUsedAi(usedAiForAny && fellBackOfflineCount === 0);

    if (!anySuccess || collectedLessons.length === 0) {
      setScanError(
        lastError ||
          'No lessons could be read from those screenshots. Try a sharper crop, Paste text, or Enter manually.'
      );
      return;
    }

    const effectiveRotation: TimetableRotation =
      detectedRot === 'two_week' || collectedLessons.some((l) => l.week === 'B')
        ? 'two_week'
        : rotation;
    if (effectiveRotation !== rotation) setRotation(effectiveRotation);
    if (detectedStyle && !existingForChild) setWeekStyle(detectedStyle);
    if (firstLabelHint && !label.trim()) setLabel(firstLabelHint);
    if (firstSchoolHint && !schoolName.trim()) setSchoolName(firstSchoolHint);

    setStudentHint(firstStudentHint);
    setConfidenceNotes(Array.from(new Set(notes)));
    const deduped = deduplicateTimetableLessons(collectedLessons, effectiveRotation);
    setDedupedCount(Math.max(0, collectedLessons.length - deduped.length));
    const cleaned = sanitizeTimetableLessonsList(deduped, effectiveRotation);
    setImportOrigin('scan');
    setMatchedDates(
      Array.from(matchedMap.values()).sort((a, b) => a.date.localeCompare(b.date))
    );
    if (existingForChild) {
      const hasSingleDayHint = screenshots.some((s) => s.dayHint !== 0);
      setMergeMode(pickSmartMergeMode(cleaned, effectiveRotation, hasSingleDayHint));
    }
    setDraftLessons(cleaned);
    setReviewWeek(cleaned.some((l) => l.week === 'A') ? 'A' : 'B');
    setReviewDay('all');
    setStep('review');
  };

  const handleScanScreenshots = () => runScreenshotPipeline('ai');
  const handleScanScreenshotsOffline = () => runScreenshotPipeline('offline');

  const updateLessonField = <K extends keyof TimetableLesson>(
    id: string,
    field: K,
    value: TimetableLesson[K]
  ) => {
    setDraftLessons((prev) =>
      prev.map((l) => (l.id === id ? { ...l, [field]: value } : l))
    );
  };

  const deleteDraftLesson = (id: string) => {
    setDraftLessons((prev) => prev.filter((l) => l.id !== id));
  };

  const addBlankLesson = () => {
    const targetDay: TimetableDayNumber = reviewDay === 'all' ? 1 : reviewDay;
    const newItem: TimetableLesson = {
      id: makeSafeId('lsn'),
      week: rotation === 'single' ? 'A' : reviewWeek,
      day: targetDay,
      period: '',
      startTime: '09:00',
      endTime: '10:00',
      subject: '',
      room: '',
      teacher: '',
      kind: 'lesson',
    };
    setDraftLessons((prev) => [...prev, newItem]);
  };

  const { weekACount, weekBCount, breakCount } = useMemo(() => {
    let a = 0;
    let b = 0;
    let brk = 0;
    for (const l of draftLessons) {
      if (l.kind === 'break') brk += 1;
      if (includeBreaks || l.kind !== 'break') {
        if (l.week === 'A') a += 1;
        else if (l.week === 'B') b += 1;
      }
    }
    return { weekACount: a, weekBCount: b, breakCount: brk };
  }, [draftLessons, includeBreaks]);

  const studentNameMismatch = Boolean(
    studentHint &&
      selectedChild &&
      !selectedChild.name.toLowerCase().includes(studentHint.toLowerCase().split(/\s+/)[0]) &&
      !studentHint.toLowerCase().includes(selectedChild.name.toLowerCase().split(/\s+/)[0])
  );

  const handleParsePastedTimetable = () => {
    if (!selectedChildId) {
      setScanError('Please select or add which child this timetable belongs to first.');
      return;
    }
    const trimmed = pastedText.trim();
    if (trimmed.length < 6) {
      setScanError('Paste the timetable text (for example from Live Text, Google Lens, or SIMS) first.');
      return;
    }
    setScanError('');
    const todayISO = getTodayISO();
    const parsed = parsePastedTimetableText(
      trimmed,
      rotation === 'single' ? 'A' : thisWeekCode,
      todayISO
    );
    if (parsed.lessons.length === 0) {
      setScanError(
        'No lessons could be recognised in that pasted text. Check that day names and subjects are included, or enter manually.'
      );
      return;
    }
    const effectiveRotation: TimetableRotation =
      parsed.detectedRotation === 'two_week' || parsed.lessons.some((l) => l.week === 'B')
        ? 'two_week'
        : rotation;
    if (effectiveRotation !== rotation) setRotation(effectiveRotation);
    if (parsed.detectedWeekStyle === '12' && !existingForChild) {
      setWeekStyle('12');
    }

    const anchorMonday = getMondayOfWeekISO(todayISO);
    const resolveWeekForDate = (isoDate: string): TimetableWeekCode =>
      resolveActiveTimetableWeek(
        {
          rotation: 'two_week',
          anchorMonday,
          anchorWeek: thisWeekCode,
          skipHolidayWeeks,
          childId: selectedChildId,
        },
        isoDate,
        events
      );

    const resolvedMatchedDates = parsed.matchedDates.map((md) => ({
      date: md.date,
      day: md.day,
      week: effectiveRotation === 'two_week' ? resolveWeekForDate(md.date) : undefined,
    }));

    const resolvedLessons = sanitizeTimetableLessonsList(
      parsed.lessons.map((l) => {
        const { sourceDate, ...rest } = l;
        const resolvedWeek: TimetableWeekCode =
          effectiveRotation === 'single'
            ? 'A'
            : sourceDate
              ? resolveWeekForDate(sourceDate)
              : rest.week;
        return { ...rest, week: resolvedWeek };
      }),
      effectiveRotation
    );

    setImportOrigin('paste');
    if (existingForChild) {
      setMergeMode(pickSmartMergeMode(resolvedLessons, effectiveRotation));
    }
    setConfidenceNotes([]);
    setMatchedDates(resolvedMatchedDates);
    setDedupedCount(0);
    setDraftLessons(resolvedLessons);
    setReviewWeek(resolvedLessons.some((l) => l.week === 'A') ? 'A' : 'B');
    setReviewDay('all');
    setStep('review');
  };

  const handleSaveTimetable = async () => {
    if (!selectedChildId || saving) return;
    const filtered = (
      includeBreaks ? draftLessons : draftLessons.filter((l) => l.kind !== 'break')
    ).map((l) => ({
      ...l,
      room: l.room.trim(),
    }));
    const cleanedIncoming = sanitizeTimetableLessonsList(filtered, rotation);

    const anchorMonday = getMondayOfWeekISO(getTodayISO());
    const childDisplayName = selectedChild?.name || 'child';
    const importedSourceLabel =
      importOrigin === 'scan' && screenshots.length > 0
        ? scanUsedAi
          ? 'Imported from screenshot (AI scan)'
          : 'Imported from screenshot (offline backup)'
        : importOrigin === 'paste'
          ? 'Imported from pasted timetable text'
          : existingForChild?.sourceNote || 'Edited manually';

    setSaving(true);
    try {
      if (existingForChild) {
        const finalLessons =
          importOrigin === 'manual'
            ? cleanedIncoming
            : mergeTimetableLessons(existingForChild.lessons, cleanedIncoming, mergeMode, rotation);
        await updateTimetable(existingForChild.id, {
          childId: selectedChildId,
          label,
          schoolName,
          rotation,
          weekStyle,
          anchorMonday,
          anchorWeek: thisWeekCode,
          skipHolidayWeeks,
          showOnMyDay,
          lessons: finalLessons,
          sourceNote: importedSourceLabel,
          toastMessage: `Saved ${childDisplayName}'s timetable (${finalLessons.length} slots)`,
        });
      } else {
        await addTimetable({
          childId: selectedChildId,
          label,
          schoolName,
          rotation,
          weekStyle,
          anchorMonday,
          anchorWeek: thisWeekCode,
          skipHolidayWeeks,
          showOnMyDay,
          lessons: cleanedIncoming,
          sourceNote: importedSourceLabel,
          toastMessage: `Saved ${childDisplayName}'s timetable (${cleanedIncoming.length} slots)`,
        });
      }
      screenshots.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      onSaved(selectedChildId);
      onClose();
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save timetable.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs pt-[var(--safe-top)] sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !scanning && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tt-import-title"
        className="w-full sm:max-w-3xl max-h-[calc(94dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] bg-[#FDFBF5] dark:bg-[#0D1422] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Drag handle on mobile */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-stone-600" />
        </div>

        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-[#E6DFCC] dark:border-[#223250] bg-white dark:bg-[#152036] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="tt-import-title"
              className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-stone-50 truncate"
            >
              {step === 'setup'
                ? 'Import SIMS ID timetable'
                : selectedChild
                  ? `Review ${selectedChild.name}'s timetable`
                  : 'Review timetable'}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              {step === 'setup'
                ? 'Choose which child it belongs to, then upload 1–5 screenshots.'
                : 'Check times, subjects, rooms, and teachers before saving.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={scanning || saving}
            aria-label="Close timetable import"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-40 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4">
          {step === 'setup' ? (
            <>
              {/* Step 1: Child Association (required & always visible) */}
              <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-stone-800 dark:text-stone-100">
                    Whose timetable is this? <span className="text-rose-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setAddingChild((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {addingChild ? 'Cancel new child' : 'Add child'}
                  </button>
                </div>

                {childProfiles.length > 0 && (
                  <div className="flex flex-wrap items-start gap-3">
                    {childProfiles.map((p) => {
                      const active = selectedChildId === p.id;
                      const hasExisting = existingTimetables.some((t) => t.childId === p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={active}
                          title={p.name}
                          onClick={() => handleSelectChild(p.id)}
                          className="group flex flex-col items-center gap-1 focus:outline-none"
                        >
                          <MemberAvatar
                            profile={p}
                            size="xl"
                            showRing
                            selected={active}
                            showCheckBadge={active}
                            ringOffsetClass="ring-offset-white dark:ring-offset-[#152036]"
                            className="transition-transform group-active:scale-95"
                            ariaHidden
                          />
                          <span
                            className={`text-[11px] leading-tight max-w-[60px] truncate ${
                              active
                                ? 'font-semibold text-stone-900 dark:text-stone-100'
                                : 'font-medium text-stone-600 dark:text-stone-400'
                            }`}
                          >
                            {formatShortMemberName(p.name)}
                          </span>
                          {hasExisting && (
                            <span className="text-[10px] leading-none text-stone-400 dark:text-stone-500">
                              saved
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {addingChild && (
                  <div className="pt-2 border-t border-[#ECE6D6] dark:border-[#223250] flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newChildName}
                      onChange={(e) => setNewChildName(e.target.value)}
                      maxLength={LIMITS.PROFILE_NAME_MAX}
                      placeholder="Child's name (e.g. Oliver)"
                      className="flex-1 px-3 py-2 min-h-[40px] text-sm bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                    <div className="flex items-center gap-1.5">
                      {COLOR_CYCLE.slice(0, 6).map((c) => {
                        const mc = MEMBER_COLORS[c];
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setNewChildColor(c)}
                            aria-label={`Choose ${c} colour`}
                            className={`w-6 h-6 rounded-full ${mc.swatch} transition-transform ${
                              newChildColor === c ? 'ring-2 ring-offset-2 ring-brand-700 dark:ring-gold-400 scale-110' : 'opacity-70 hover:opacity-100'
                            }`}
                          />
                        );
                      })}
                      <button
                        type="button"
                        onClick={handleCreateChildInline}
                        disabled={!newChildName.trim() || creatingChild}
                        className="ml-1 px-3 py-2 min-h-[40px] text-xs font-semibold bg-brand-700 text-white dark:bg-gold-400 dark:text-brand-950 rounded-xl disabled:opacity-40 whitespace-nowrap"
                      >
                        {creatingChild ? 'Adding…' : 'Save child'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Year / form label & school name */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <label
                      htmlFor="tt-label-input"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Year / class label <span className="text-stone-400">(optional)</span>
                    </label>
                    <input
                      id="tt-label-input"
                      type="text"
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      maxLength={LIMITS.TIMETABLE_LABEL_MAX}
                      placeholder="e.g. Year 8 · 8B"
                      className="w-full px-3 py-2 text-sm bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tt-school-input"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      School name <span className="text-stone-400">(optional)</span>
                    </label>
                    <input
                      id="tt-school-input"
                      type="text"
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                      maxLength={LIMITS.TIMETABLE_SCHOOL_MAX}
                      placeholder="e.g. Oakwood High"
                      className="w-full px-3 py-2 text-sm bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                  </div>
                </div>
              </div>

              {/* Rotation settings */}
              <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs font-semibold text-stone-800 dark:text-stone-100 mb-1.5">
                      Timetable cycle
                    </p>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4EFE0] dark:bg-[#111A2B] rounded-xl text-xs">
                      <button
                        type="button"
                        onClick={() => setRotation('single')}
                        className={`py-2 px-2.5 rounded-lg font-medium transition-colors ${
                          rotation === 'single'
                            ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        1-week (Mon–Fri)
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotation('two_week')}
                        className={`py-2 px-2.5 rounded-lg font-medium transition-colors ${
                          rotation === 'two_week'
                            ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        2-week rotating
                      </button>
                    </div>
                  </div>

                  {rotation === 'two_week' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="text-xs font-semibold text-stone-800 dark:text-stone-100 mb-1.5">
                          Week labels
                        </p>
                        <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4EFE0] dark:bg-[#111A2B] rounded-xl text-xs">
                          <button
                            type="button"
                            onClick={() => setWeekStyle('AB')}
                            className={`py-2 rounded-lg font-medium transition-colors ${
                              weekStyle === 'AB'
                                ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                                : 'text-stone-600 dark:text-stone-400'
                            }`}
                          >
                            A / B
                          </button>
                          <button
                            type="button"
                            onClick={() => setWeekStyle('12')}
                            className={`py-2 rounded-lg font-medium transition-colors ${
                              weekStyle === '12'
                                ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                                : 'text-stone-600 dark:text-stone-400'
                            }`}
                          >
                            1 / 2
                          </button>
                        </div>
                      </div>

                      <div>
                        <p className="text-xs font-semibold text-stone-800 dark:text-stone-100 mb-1.5">
                          This week is
                        </p>
                        <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4EFE0] dark:bg-[#111A2B] rounded-xl text-xs">
                          <button
                            type="button"
                            onClick={() => setThisWeekCode('A')}
                            className={`py-2 rounded-lg font-medium transition-colors ${
                              thisWeekCode === 'A'
                                ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                                : 'text-stone-600 dark:text-stone-400'
                            }`}
                          >
                            {formatWeekLabel('A', weekStyle, true)}
                          </button>
                          <button
                            type="button"
                            onClick={() => setThisWeekCode('B')}
                            className={`py-2 rounded-lg font-medium transition-colors ${
                              thisWeekCode === 'B'
                                ? 'bg-white dark:bg-[#1E2E4D] text-stone-950 dark:text-white shadow-xs'
                                : 'text-stone-600 dark:text-stone-400'
                            }`}
                          >
                            {formatWeekLabel('B', weekStyle, true)}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {rotation === 'two_week' && (
                  <label className="inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={skipHolidayWeeks}
                      onChange={(e) => setSkipHolidayWeeks(e.target.checked)}
                      className="w-4 h-4 rounded accent-brand-700 dark:accent-gold-400"
                    />
                    <span>Pause Week {weekStyle === '12' ? '1/2' : 'A/B'} alternation during saved school holiday weeks</span>
                  </label>
                )}
              </div>

              {/* Screenshot uploader (supports 1–5 images) */}
              <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-stone-800 dark:text-stone-100">
                      SIMS ID screenshots ({screenshots.length}/{MAX_SCREENSHOTS})
                    </p>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      Upload a combined Week {weekStyle === '12' ? '1 & 2' : 'A & B'} sheet, separate Week {weekStyle === '12' ? '1 & 2' : 'A & B'} shots, or daily phone screenshots.
                    </p>
                  </div>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => void handleFilesSelected(e.target.files)}
                  className="hidden"
                />

                {screenshots.length < MAX_SCREENSHOTS && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={scanning}
                      className="w-full py-5 px-4 border-2 border-dashed border-[#DAD1BA] dark:border-[#33486E] hover:border-brand-500 dark:hover:border-gold-400 rounded-2xl bg-[#FDFBF5] dark:bg-[#111A2B] flex flex-col items-center justify-center gap-1.5 text-center transition-colors disabled:opacity-50"
                    >
                      <ImagePlus className="w-6 h-6 text-brand-700 dark:text-gold-400" />
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                        {screenshots.length === 0
                          ? 'Choose SIMS ID screenshot(s)'
                          : 'Add another screenshot'}
                      </span>
                      <span className="text-[11px] text-stone-500 dark:text-stone-400">
                        PNG, JPG, or WebP · Smart AI reader with automatic offline backup
                      </span>
                    </button>

                    {isNativePlatform() && (
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={async () => {
                          setScanError('');
                          try {
                            const file = await captureNativePhotoFile('timetable');
                            if (file) {
                              void triggerHaptic('light');
                              await handleFilesSelected([file]);
                            }
                          } catch (err) {
                            setScanError(
                              err instanceof Error ? err.message : 'Could not capture timetable photo.'
                            );
                          }
                        }}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-500 text-white dark:text-brand-950 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                      >
                        <Camera className="w-4 h-4" />
                        Take photo of printed timetable
                      </button>
                    )}
                  </div>
                )}

                {screenshots.length > 0 && (
                  <div className="space-y-2">
                    {screenshots.map((shot) => (
                      <div
                        key={shot.id}
                        className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <img
                            src={shot.previewUrl}
                            alt={shot.name}
                            className="w-14 h-12 rounded-lg object-cover border border-[#DAD1BA] dark:border-[#33486E] shrink-0 bg-white"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-stone-900 dark:text-stone-100 truncate">
                              {shot.name}
                            </p>
                            {shot.status === 'reading' && (
                              <p className="text-[11px] text-brand-700 dark:text-gold-400 inline-flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                {scanningText || 'Reading lessons…'}
                              </p>
                            )}
                            {shot.status === 'done' && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 tabular-nums">
                                <Check className="w-3 h-3" />
                                {shot.extractedCount} slots found
                              </p>
                            )}
                            {shot.status === 'error' && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                                {shot.error}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 sm:shrink-0">
                          {rotation === 'two_week' && (
                            <select
                              aria-label="Which week this screenshot shows"
                              value={shot.weekHint}
                              disabled={scanning}
                              onChange={(e) =>
                                setScreenshots((prev) =>
                                  prev.map((s) =>
                                    s.id === shot.id
                                      ? {
                                          ...s,
                                          weekHint: e.target.value as QueuedScreenshot['weekHint'],
                                        }
                                      : s
                                  )
                                )
                              }
                              className="min-w-0 max-w-full px-2 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-100"
                            >
                              <option value="auto">Auto week</option>
                              <option value="A">{formatWeekLabel('A', weekStyle)}</option>
                              <option value="B">{formatWeekLabel('B', weekStyle)}</option>
                              <option value="both">Both weeks</option>
                            </select>
                          )}

                          <select
                            aria-label="Optional single day hint"
                            value={shot.dayHint}
                            disabled={scanning}
                            onChange={(e) =>
                              setScreenshots((prev) =>
                                prev.map((s) =>
                                  s.id === shot.id
                                    ? {
                                        ...s,
                                        dayHint: Number(e.target.value) as QueuedScreenshot['dayHint'],
                                      }
                                    : s
                                )
                              )
                            }
                            className="min-w-0 max-w-full px-2 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-100"
                          >
                            <option value={0}>Auto day / date</option>
                            {TIMETABLE_DAYS.map((d) => (
                              <option key={d.day} value={d.day}>
                                {d.full} only
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            onClick={() => removeScreenshot(shot.id)}
                            disabled={scanning}
                            aria-label={`Remove ${shot.name}`}
                            className="p-1.5 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg disabled:opacity-40"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {scanError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-800 dark:text-rose-200 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{scanError}</span>
                  </div>
                  {screenshots.length > 0 && selectedChildId && !scanning && (
                    <div className="pl-6">
                      <button
                        type="button"
                        onClick={() => void handleScanScreenshotsOffline()}
                        className="text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline"
                      >
                        Try offline reader only
                      </button>
                    </div>
                  )}
                </div>
              )}

              {pasteOpen && (
                <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="tt-paste-text"
                      className="text-xs font-semibold text-stone-800 dark:text-stone-100"
                    >
                      Paste copied timetable text
                    </label>
                    <button
                      type="button"
                      onClick={() => setPasteOpen(false)}
                      className="text-[11px] text-stone-500 dark:text-stone-400 hover:underline"
                    >
                      Hide
                    </button>
                  </div>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Works offline if you copied text from your photo (Live Text / Google Lens) or SIMS—supports Week A / B, days, times, and <span className="font-medium">Room | Teacher</span> lines like <span className="font-medium">46 | Miss G L Henderson</span>.
                  </p>
                  <textarea
                    id="tt-paste-text"
                    rows={5}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder={'WEEK A\nMonday\nScience\n08:55\n09:55\n46 | Miss G L Henderson'}
                    className="w-full px-3 py-2 text-xs bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!pastedText.trim() || !selectedChildId}
                      onClick={handleParsePastedTimetable}
                      className="px-3.5 py-2 min-h-[38px] text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl disabled:opacity-40 transition-colors"
                    >
                      Read pasted text
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Step 2: Review & Edit with unmistakable child banner */}
              {selectedChild && (
                <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl px-3.5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <MemberAvatar profile={selectedChild} size="md" ariaHidden />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-stone-900 dark:text-stone-50 truncate">
                        Saving to {selectedChild.name}&apos;s timetable
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                        {[
                          label.trim() || null,
                          schoolName.trim() || null,
                          rotation === 'two_week'
                            ? `2-week (${formatWeekLabel('A', weekStyle)} / ${formatWeekLabel('B', weekStyle)})`
                            : '1-week (Mon–Fri)',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep('setup')}
                    className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
                  >
                    Change child / setup
                  </button>
                </div>
              )}

              {studentNameMismatch && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    The screenshot mentions <strong>{studentHint}</strong>, and you&apos;re saving to{' '}
                    <strong>{selectedChild?.name}</strong>. Double-check the right child is selected before saving.
                  </span>
                </div>
              )}

              {(matchedDates.length > 0 || dedupedCount > 0) && (
                <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-950 dark:text-emerald-100 flex items-start gap-2">
                  <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700 dark:text-emerald-400" />
                  <div className="space-y-0.5 min-w-0">
                    {matchedDates.length > 0 && (
                      <p className="tabular-nums">
                        <span className="font-semibold">Matched dates:</span>{' '}
                        {matchedDates
                          .map((m) => {
                            const dayPart = `${formatShortDate(m.date)} → ${formatDayName(m.day, true)}`;
                            return rotation === 'two_week' && m.week
                              ? `${dayPart} (${formatWeekLabel(m.week, weekStyle, true)})`
                              : dayPart;
                          })
                          .join(' · ')}
                      </p>
                    )}
                    {dedupedCount > 0 && (
                      <p className="text-emerald-800 dark:text-emerald-200/90 tabular-nums">
                        {dedupedCount} duplicate {dedupedCount === 1 ? 'slot' : 'slots'} combined across overlapping screenshots.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {confidenceNotes.length > 0 && (
                <div className="p-3 rounded-xl bg-[#F4EFE0] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] text-xs text-stone-700 dark:text-stone-200 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">Note from screenshot scan</p>
                    {screenshots.length > 0 && !scanUsedAi && !scanning && (
                      <button
                        type="button"
                        onClick={() => void handleScanScreenshots()}
                        className="text-xs font-semibold text-brand-700 dark:text-gold-400 hover:underline"
                      >
                        Retry with smart AI
                      </button>
                    )}
                  </div>
                  {confidenceNotes.map((n, i) => (
                    <p key={i}>{n}</p>
                  ))}
                </div>
              )}

              {/* Merge mode & Week A/B (Mon–Fri) coverage */}
              {(existingForChild && importOrigin !== 'manual') || previewCoverage.some((c) => c.missingDays.length > 0) ? (
                <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-3 space-y-2.5 text-xs">
                  {existingForChild && importOrigin !== 'manual' && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="font-medium text-stone-700 dark:text-stone-200">
                        {selectedChild?.name} already has {existingForChild.lessons.length} saved slots:
                      </span>
                      <select
                        aria-label="How to combine with existing timetable"
                        value={mergeMode}
                        onChange={(e) => setMergeMode(e.target.value as TimetableMergeMode)}
                        className="w-full sm:w-auto min-w-0 max-w-full px-2.5 py-1.5 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100 font-medium"
                      >
                        <option value="replace_days">Update imported days only (keep other saved days)</option>
                        <option value="fill_missing_days">Fill missing days only (keep existing days)</option>
                        <option value="merge">Add &amp; merge into existing slots</option>
                        <option value="replace_weeks">Replace imported week(s) only</option>
                        <option value="replace_all">Replace entire timetable</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400">
                      <span className="font-medium">
                        {existingForChild && importOrigin !== 'manual'
                          ? 'Coverage after saving'
                          : 'Week days covered'}
                      </span>
                      <span>Tap a day to view or add lessons</span>
                    </div>
                    <div className="space-y-1">
                      {previewCoverage.map((cov) => (
                        <div
                          key={cov.week}
                          className="flex flex-wrap items-center gap-1.5 text-[11px]"
                        >
                          {rotation === 'two_week' && (
                            <span className="font-semibold text-stone-700 dark:text-stone-200 min-w-[52px]">
                              {formatWeekLabel(cov.week, weekStyle, true)}
                            </span>
                          )}
                          {cov.days.map((dInfo) => {
                            const dayMeta = TIMETABLE_DAYS.find((td) => td.day === dInfo.day);
                            return (
                              <button
                                key={dInfo.day}
                                type="button"
                                onClick={() => {
                                  if (rotation === 'two_week') setReviewWeek(cov.week);
                                  setReviewDay(dInfo.day);
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border tabular-nums transition-colors ${
                                  dInfo.filled
                                    ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                    : 'bg-[#FAF7EE] dark:bg-[#111A2B] border-dashed border-[#DAD1BA] dark:border-[#33486E] text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                                }`}
                              >
                                <span>{dayMeta?.short}</span>
                                <span>{dInfo.filled ? dInfo.count : '—'}</span>
                              </button>
                            );
                          })}
                          <span className="text-stone-400 dark:text-stone-500 tabular-nums ml-auto">
                            {cov.filledCount}/5 days
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Filter & toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {rotation === 'two_week' && (
                    <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-xl text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => setReviewWeek('A')}
                        className={`px-2.5 py-1.5 rounded-lg font-medium tabular-nums ${
                          reviewWeek === 'A'
                            ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        {formatWeekLabel('A', weekStyle)} ({weekACount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewWeek('B')}
                        className={`px-2.5 py-1.5 rounded-lg font-medium tabular-nums ${
                          reviewWeek === 'B'
                            ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        {formatWeekLabel('B', weekStyle)} ({weekBCount})
                      </button>
                    </div>
                  )}

                  <select
                    aria-label="Filter day in review"
                    value={reviewDay}
                    onChange={(e) =>
                      setReviewDay(
                        e.target.value === 'all'
                          ? 'all'
                          : (Number(e.target.value) as TimetableDayNumber)
                      )
                    }
                    className="min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-800 dark:text-stone-100"
                  >
                    <option value="all">All days (Mon–Fri)</option>
                    {TIMETABLE_DAYS.map((d) => (
                      <option key={d.day} value={d.day}>
                        {d.full}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  {breakCount > 0 && (
                    <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeBreaks}
                        onChange={(e) => setIncludeBreaks(e.target.checked)}
                        className="w-3.5 h-3.5 rounded accent-brand-700 dark:accent-gold-400"
                      />
                      <span>Include breaks ({breakCount})</span>
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={addBlankLesson}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold text-brand-700 dark:text-gold-400 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] rounded-xl whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add slot
                  </button>
                </div>
              </div>

              {/* Editable lesson list */}
              {visibleDraftLessons.length === 0 ? (
                <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 text-center space-y-2">
                  <p className="text-sm font-medium text-stone-700 dark:text-stone-200">
                    No slots listed for this view yet.
                  </p>
                  <button
                    type="button"
                    onClick={addBlankLesson}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-brand-700 dark:text-gold-400 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add first lesson
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {sortedVisibleDraftLessons.map((lsn) => (
                    <div
                      key={lsn.id}
                      className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-2.5 sm:p-3 space-y-2"
                    >
                      <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-center">
                        <select
                          aria-label="Day"
                          value={lsn.day}
                          onChange={(e) =>
                            updateLessonField(
                              lsn.id,
                              'day',
                              Number(e.target.value) as TimetableDayNumber
                            )
                          }
                          className="col-span-4 sm:col-span-2 px-2 py-1.5 text-xs bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        >
                          {TIMETABLE_DAYS.map((d) => (
                            <option key={d.day} value={d.day}>
                              {d.short}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          value={lsn.subject}
                          onChange={(e) => updateLessonField(lsn.id, 'subject', e.target.value)}
                          maxLength={LIMITS.TIMETABLE_SUBJECT_MAX}
                          placeholder="Subject (e.g. Maths)"
                          className="col-span-7 sm:col-span-3 px-2.5 py-1.5 text-xs font-semibold bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />

                        <button
                          type="button"
                          onClick={() => deleteDraftLesson(lsn.id)}
                          aria-label="Delete slot"
                          className="col-span-1 sm:order-last flex items-center justify-center p-1.5 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        <input
                          type="time"
                          aria-label="Start time"
                          value={lsn.startTime}
                          onChange={(e) => updateLessonField(lsn.id, 'startTime', e.target.value)}
                          className="col-span-6 sm:col-span-3 px-2 py-1.5 text-xs tabular-nums bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                        <input
                          type="time"
                          aria-label="End time"
                          value={lsn.endTime}
                          onChange={(e) => updateLessonField(lsn.id, 'endTime', e.target.value)}
                          className="col-span-6 sm:col-span-3 px-2 py-1.5 text-xs tabular-nums bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                      </div>

                      <div className="grid grid-cols-12 gap-1.5 sm:gap-2">
                        <input
                          type="text"
                          value={lsn.period}
                          onChange={(e) => updateLessonField(lsn.id, 'period', e.target.value)}
                          maxLength={LIMITS.TIMETABLE_PERIOD_MAX}
                          placeholder="Period (P1)"
                          className="col-span-3 sm:col-span-2 px-2 py-1 text-[11px] bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg text-stone-700 dark:text-stone-200 placeholder:text-stone-400"
                        />
                        <input
                          type="text"
                          value={lsn.room}
                          onChange={(e) => updateLessonField(lsn.id, 'room', e.target.value)}
                          maxLength={LIMITS.TIMETABLE_ROOM_MAX}
                          placeholder="Room"
                          className="col-span-4 sm:col-span-3 px-2 py-1 text-[11px] bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg text-stone-700 dark:text-stone-200 placeholder:text-stone-400"
                        />
                        <input
                          type="text"
                          value={lsn.teacher}
                          onChange={(e) => updateLessonField(lsn.id, 'teacher', e.target.value)}
                          maxLength={LIMITS.TIMETABLE_TEACHER_MAX}
                          placeholder="Teacher"
                          className="col-span-5 sm:col-span-4 px-2 py-1 text-[11px] bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg text-stone-700 dark:text-stone-200 placeholder:text-stone-400"
                        />
                        <select
                          aria-label="Slot type"
                          value={lsn.kind}
                          onChange={(e) =>
                            updateLessonField(lsn.id, 'kind', e.target.value as TimetableLessonKind)
                          }
                          className="col-span-12 sm:col-span-3 px-2 py-1 text-[11px] bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg text-stone-700 dark:text-stone-200"
                        >
                          {(Object.keys(LESSON_KIND_LABELS) as TimetableLessonKind[]).map((k) => (
                            <option key={k} value={k}>
                              {LESSON_KIND_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <label className="inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={showOnMyDay}
                  onChange={(e) => setShowOnMyDay(e.target.checked)}
                  className="w-4 h-4 rounded accent-brand-700 dark:accent-gold-400"
                />
                <span>Show {selectedChild?.name ? `${selectedChild.name}'s` : 'these'} lessons in Today&apos;s lessons on My Day</span>
              </label>
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 pb-[max(0.75rem,var(--safe-bottom))] border-t border-[#E6DFCC] dark:border-[#223250] bg-white dark:bg-[#152036] flex flex-wrap items-center justify-between gap-2 shrink-0">
          {step === 'setup' ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={scanning || !selectedChildId}
                  onClick={() => {
                    setImportOrigin('manual');
                    setDraftLessons(existingForChild?.lessons ? [...existingForChild.lessons] : []);
                    setStep('review');
                  }}
                  className="text-xs font-medium text-stone-600 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white hover:underline disabled:opacity-40"
                >
                  Enter manually instead
                </button>
                <span aria-hidden="true" className="text-stone-300 dark:text-stone-600 text-xs">
                  ·
                </span>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => setPasteOpen((v) => !v)}
                  className="text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline disabled:opacity-40"
                >
                  {pasteOpen ? 'Hide paste box' : 'Paste text instead'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={scanning}
                  className="px-3.5 py-2 min-h-[42px] text-xs sm:text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl disabled:opacity-40"
                >
                  Cancel
                </button>
                {screenshots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleScanScreenshotsOffline()}
                    disabled={scanning || !selectedChildId}
                    title="Run local browser OCR only without calling the server"
                    className="px-3 py-2 min-h-[44px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl disabled:opacity-40 whitespace-nowrap"
                  >
                    Read offline only
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleScanScreenshots()}
                  disabled={scanning || !selectedChildId || screenshots.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl disabled:opacity-40 transition-colors"
                >
                  {scanning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {scanningText || 'Scanning timetable…'}
                    </>
                  ) : (
                    <>
                      {screenshots.some((s) => s.status === 'error') && (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      Scan {screenshots.length > 1 ? `${screenshots.length} screenshots` : 'screenshot'}
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('setup')}
                disabled={saving}
                className="px-3 py-2 min-h-[42px] text-xs sm:text-sm font-medium text-stone-600 dark:text-stone-300 hover:text-stone-950 dark:hover:text-white"
              >
                ← Back
              </button>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className="px-3.5 py-2 min-h-[42px] text-xs sm:text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveTimetable()}
                  disabled={saving || !selectedChildId}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl disabled:opacity-40 transition-colors"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      Save {selectedChild ? `${selectedChild.name}'s` : ''} timetable
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
