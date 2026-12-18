import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isSelectablePillRole, resolveMemberColorHex } from '../data/categories';
import {
  LIMITS,
  type ChecklistItem,
  type FamilyEvent,
  type LetterCategory,
  type OCRScanResult,
} from '../types';
import { getTodayISO, makeSafeId } from '../utils/dateUtils';
import { resolveApiUrl } from '../utils/apiClient';
import { captureNativePhotoFile, isNativePlatform, triggerHaptic } from '../lib/nativePlatform';
import { enqueueOfflineSyncItem, removeOfflineSyncItem } from '../lib/offlineSyncQueue';
import {
  describeNetworkError,
  fetchWithTimeout,
  isNavigatorOffline,
} from '../utils/fetchUtils';
import {
  rotateCanvas90,
  type QuadCorners,
  type ScanFilterMode,
} from '../utils/documentScan';
import {
  ALLOWED_LETTER_MIME_TYPES,
  LETTER_CATEGORY_LABELS,
  MAX_LETTER_IMAGE_UPLOAD_BYTES,
  MAX_LETTER_UPLOAD_BYTES,
  canvasToCompressedJpegWithOcrAsync,
  captureVideoFrameToCanvas,
  estimateDataUrlKB,
  fileToBase64,
  getRecommendedScanMaxDim,
  isMobileConstrainedDevice,
  isUsableCanvas,
  loadDataUrlToCanvas,
  loadImageFileToCanvas,
  normalizeLetterCategory,
  releaseCanvas,
  renderPdfPagesToJpegs,
  resolveLetterMimeType,
} from '../utils/letterUtils';
import { DocumentEnhanceStep } from './DocumentEnhanceStep';

interface ScannerErrorBoundaryProps {
  onReset: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

interface ScannerErrorBoundaryState {
  hasError: boolean;
}

class ScannerErrorBoundary extends React.Component<
  ScannerErrorBoundaryProps,
  ScannerErrorBoundaryState
> {
  state: ScannerErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ScannerErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(err: unknown) {
    console.warn('Letter scanner recovered from error:', err instanceof Error ? err.message : 'unknown');
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 text-center max-w-md mx-auto space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 flex items-center justify-center">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
              Scanner ran out of memory
            </h3>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Your device couldn’t finish processing that image. Try using the in-app camera or choosing a photo with “Straighten &amp; enhance” switched off.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onReset();
              }}
              className="px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onClose();
              }}
              className="px-4 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface LetterScannerModalProps {
  open: boolean;
  attachToEvent?: FamilyEvent | null;
  initialMode?: 'appointment' | 'archive';
  onClose: () => void;
  onSaved?: (info: { eventId?: string; letterId: string }) => void;
}

type Stage = 'capture' | 'camera' | 'enhance' | 'review';

interface ScannedPageDraft {
  id: string;
  imageDataUrl: string;
  ocrBase64: string;
  isPdfPage: boolean;
  hasAppliedFilter: boolean;
  corners?: QuadCorners;
  filter: ScanFilterMode;
}

export function LetterScannerModal({
  open,
  attachToEvent = null,
  initialMode = 'appointment',
  onClose,
  onSaved,
}: LetterScannerModalProps) {
  const { profiles, saveEventWithLetter, attachLetterToEvent, saveLetterOnly } = useFamily();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const appendFileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [stage, setStage] = useState<Stage>('capture');
  const [isDragging, setIsDragging] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [preparingText, setPreparingText] = useState('Preparing compressed letter copy...');
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  const [captureError, setCaptureError] = useState('');
  const [ocrNotice, setOcrNotice] = useState('');
  const [confidenceNote, setConfidenceNote] = useState('');

  // Multi-page compressed drafts (page 1..15)
  const [pages, setPages] = useState<ScannedPageDraft[]>([]);
  const pagesRef = useRef<ScannedPageDraft[]>([]);
  pagesRef.current = pages;
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [enhancePageIdx, setEnhancePageIdx] = useState<number | null>(null);
  const [cameraAppendMode, setCameraAppendMode] = useState(false);
  const [fileName, setFileName] = useState('appointment-letter.jpg');
  const [reportedPageCount, setReportedPageCount] = useState(1);

  // In-memory source canvas for non-destructive document scan enhancement of a single page
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scanCorners, setScanCorners] = useState<QuadCorners | undefined>(undefined);
  const [scanFilter, setScanFilter] = useState<ScanFilterMode>('clean-colour');
  const [enhancePhotos, setEnhancePhotos] = useState<boolean>(() => !isMobileConstrainedDevice());
  const [reopeningEnhance, setReopeningEnhance] = useState(false);
  const [ocrAlreadyRun, setOcrAlreadyRun] = useState(false);
  const [ocrSucceeded, setOcrSucceeded] = useState(false);
  const [scanProgressText, setScanProgressText] = useState('');
  const [scanMethodLabel, setScanMethodLabel] = useState<'offline-pdf' | 'offline-ocr' | 'ai' | ''>('');
  const [searchableText, setSearchableText] = useState('');
  const lastPdfFileRef = useRef<File | null>(null);
  const cameraStageRef = useRef<HTMLDivElement | null>(null);
  const [cameraVideoDims, setCameraVideoDims] = useState<{ w: number; h: number } | null>(null);
  const [cameraStageDims, setCameraStageDims] = useState<{ w: number; h: number } | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const cameraSessionRef = useRef(0);
  const ocrSessionRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  const cancelPendingOcr = useCallback(() => {
    ocrSessionRef.current += 1;
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const replaceSourceCanvas = useCallback((next: HTMLCanvasElement | null) => {
    if (sourceCanvasRef.current && sourceCanvasRef.current !== next) {
      releaseCanvas(sourceCanvasRef.current);
    }
    sourceCanvasRef.current = next;
    setSourceCanvas(next);
  }, []);

  // Editable appointment & letter metadata
  const effectiveDefaultMode: 'appointment' | 'archive' = attachToEvent ? 'appointment' : initialMode;
  const [scanIntent, setScanIntent] = useState<'appointment' | 'archive'>(effectiveDefaultMode);
  const [addToCalendar, setAddToCalendar] = useState(effectiveDefaultMode === 'appointment');
  const [title, setTitle] = useState('');
  const [letterDate, setLetterDate] = useState('');
  const [letterCategory, setLetterCategory] = useState<LetterCategory>(
    effectiveDefaultMode === 'archive' ? 'clinical' : 'appointment'
  );
  const [startDate, setStartDate] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [patientName, setPatientName] = useState('');
  const memberSelectedManuallyRef = useRef(false);
  const [hospital, setHospital] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [clinician, setClinician] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [newCheckItem, setNewCheckItem] = useState('');
  const [notes, setNotes] = useState('');
  const [extractedSummary, setExtractedSummary] = useState('');

  const stopCamera = useCallback(() => {
    cameraSessionRef.current += 1;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraVideoDims(null);
  }, []);

  useEffect(() => {
    if (stage !== 'camera') return;
    const el = cameraStageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCameraStageDims({ w: rect.width, h: rect.height });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [stage]);

  const resetAll = useCallback(() => {
    cancelPendingOcr();
    stopCamera();
    setStage('capture');
    setIsDragging(false);
    setPreparing(false);
    setPreparingText('Preparing compressed letter copy...');
    setScanning(false);
    setSaving(false);
    setZoomed(false);
    setCaptureError('');
    setOcrNotice('');
    setConfidenceNote('');
    setPages([]);
    setActivePageIdx(0);
    setEnhancePageIdx(null);
    setCameraAppendMode(false);
    setFileName('appointment-letter.jpg');
    setReportedPageCount(1);
    replaceSourceCanvas(null);
    setScanCorners(undefined);
    setScanFilter('clean-colour');
    setReopeningEnhance(false);
    setOcrAlreadyRun(false);
    setOcrSucceeded(false);
    setScanProgressText('');
    setScanMethodLabel('');
    setSearchableText('');
    lastPdfFileRef.current = null;
    const nextMode: 'appointment' | 'archive' = attachToEvent ? 'appointment' : initialMode;
    setScanIntent(nextMode);
    setAddToCalendar(!attachToEvent && nextMode === 'appointment');
    setTitle(attachToEvent?.title || '');
    setLetterDate('');
    setLetterCategory(nextMode === 'archive' ? 'clinical' : 'appointment');
    setStartDate(attachToEvent?.startDate || '');
    setAllDay(attachToEvent?.allDay ?? false);
    setStartTime(attachToEvent?.startTime || '');
    setEndTime(attachToEvent?.endTime || '');
    setMemberIds(attachToEvent?.memberIds || []);
    setPatientName('');
    memberSelectedManuallyRef.current = Boolean(attachToEvent?.memberIds?.length);
    setHospital('');
    setDepartment('');
    setLocation(attachToEvent?.location || '');
    setClinician(attachToEvent?.clinician || '');
    setReferenceNumber(attachToEvent?.referenceNumber || '');
    setContactPhone('');
    setChecklist(attachToEvent?.checklist || []);
    setNewCheckItem('');
    setNotes(attachToEvent?.notes || '');
    setExtractedSummary('');
  }, [attachToEvent, cancelPendingOcr, initialMode, replaceSourceCanvas, stopCamera]);

  useEffect(() => {
    if (open) {
      resetAll();
    } else {
      cancelPendingOcr();
      stopCamera();
      replaceSourceCanvas(null);
    }
  }, [cancelPendingOcr, open, replaceSourceCanvas, resetAll, stopCamera]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelPendingOcr();
      stopCamera();
      releaseCanvas(sourceCanvasRef.current);
      sourceCanvasRef.current = null;
    };
  }, [cancelPendingOcr, stopCamera]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, stopCamera]);

  // Attach MediaStream once video mounts
  useEffect(() => {
    if (stage === 'camera' && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
  }, [stage]);

  const matchPatientToProfiles = useCallback(
    (name: string): string[] => {
      const clean = name.trim().toLowerCase();
      if (!clean) return [];
      const tokens = clean.split(/\s+/).filter((t) => t.length >= 2);
      const matches = profiles
        .filter((p) => {
          const pName = p.name.trim().toLowerCase();
          if (!pName) return false;
          return clean.includes(pName) || tokens.some((tok) => pName === tok);
        })
        .map((p) => p.id);
      return matches.slice(0, 3);
    },
    [profiles]
  );

  const applyExtractedResult = useCallback(
    (ex: OCRScanResult) => {
      const detectedCat = normalizeLetterCategory(
        ex.letterCategory,
        scanIntent === 'archive' ? 'other' : 'appointment'
      );
      setLetterCategory(attachToEvent ? 'appointment' : detectedCat);
      if (ex.letterDate) {
        setLetterDate(ex.letterDate);
      } else if (scanIntent === 'archive' && ex.startDate) {
        setLetterDate(ex.startDate);
      }

      if (!attachToEvent) {
        setTitle(
          ex.title || (scanIntent === 'archive' ? 'Hospital Letter' : 'Hospital Appointment')
        );
        if (ex.startDate) setStartDate(ex.startDate);
        if (ex.startTime) {
          setAllDay(false);
          setStartTime(ex.startTime);
          setEndTime(ex.endTime || '');
        } else {
          setAllDay(true);
          setStartTime('');
          setEndTime('');
        }
        const locParts = [ex.hospital, ex.location].filter(Boolean);
        const dedupedLoc =
          ex.location && ex.hospital && ex.location.toLowerCase().includes(ex.hospital.toLowerCase())
            ? ex.location
            : locParts.join(' — ');
        setLocation(dedupedLoc.slice(0, LIMITS.EVENT_LOCATION_MAX));

        const clinParts = [ex.clinician, ex.department].filter(Boolean);
        const dedupedClin =
          ex.clinician && ex.department && ex.clinician.toLowerCase().includes(ex.department.toLowerCase())
            ? ex.clinician
            : clinParts.join(' · ');
        setClinician(dedupedClin.slice(0, LIMITS.EVENT_CLINICIAN_MAX));

        if (ex.checklist.length > 0) {
          setChecklist(
            ex.checklist.map((text) => ({
              id: makeSafeId('chk'),
              text: text.slice(0, LIMITS.CHECKLIST_TEXT_MAX),
              done: false,
            }))
          );
        }
        const notePieces = [
          ex.notes,
          ex.contactPhone ? `Clinic phone: ${ex.contactPhone}` : '',
        ].filter(Boolean);
        setNotes(notePieces.join('\n').slice(0, LIMITS.EVENT_NOTES_MAX));

        if (!memberSelectedManuallyRef.current) {
          const matchedIds = matchPatientToProfiles(ex.patientName);
          if (matchedIds.length > 0) setMemberIds(matchedIds);
        }
      } else {
        if (!title && ex.title) setTitle(ex.title);
        if (!startDate && ex.startDate) setStartDate(ex.startDate);
      }

      if (!memberSelectedManuallyRef.current) {
        setPatientName(ex.patientName || '');
      }
      setHospital(ex.hospital || '');
      setDepartment(ex.department || '');
      if (ex.referenceNumber) setReferenceNumber(ex.referenceNumber);
      setContactPhone(ex.contactPhone || '');
      setExtractedSummary(ex.extractedSummary || '');
      if (ex.searchableText) {
        setSearchableText((prev) =>
          ex.searchableText && ex.searchableText.length >= prev.length
            ? ex.searchableText
            : prev || ex.searchableText || ''
        );
      }
      setConfidenceNote(ex.confidenceNote || '');
    },
    [attachToEvent, matchPatientToProfiles, scanIntent, startDate, title]
  );

  const runServerOcr = useCallback(
    async (
      targetPages: ScannedPageDraft[],
      pdfFile?: File | null
    ) => {
      cancelPendingOcr();
      const sessionId = ocrSessionRef.current;
      const controller = new AbortController();
      ocrAbortRef.current = controller;
      const isCancelled = () =>
        !mountedRef.current || !openRef.current || ocrSessionRef.current !== sessionId;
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
      setScanProgressText(
        targetPages.length > 1
          ? `Sending ${targetPages.length} pages to AI fallback scanner…`
          : 'Sending copy to AI fallback scanner…'
      );
      setOcrNotice('');
      setConfidenceNote('');
      try {
        const postScan = async (payloadBody: Record<string, unknown>) => {
          const delays = [2200];
          const maxAttempts = delays.length + 1;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (isCancelled()) {
              return {
                resp: new Response(null, { status: 499 }),
                data: {} as { ok?: boolean; extracted?: OCRScanResult; error?: string },
              };
            }
            const resp = await fetchWithTimeout(
              resolveApiUrl('/api/scan-letter'),
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payloadBody),
              },
              60_000,
              controller.signal
            );
            if (isCancelled()) {
              return {
                resp,
                data: {} as { ok?: boolean; extracted?: OCRScanResult; error?: string },
              };
            }
            let data: { ok?: boolean; extracted?: OCRScanResult; error?: string } = {};
            try {
              data = (await resp.json()) as {
                ok?: boolean;
                extracted?: OCRScanResult;
                error?: string;
              };
            } catch {
              data = {};
            }
            if (resp.ok && data.extracted) {
              return { resp, data };
            }
            if (
              (resp.status === 429 || resp.status === 503 || resp.status === 504) &&
              attempt < maxAttempts &&
              !isNavigatorOffline()
            ) {
              await sleepInterruptible(delays[attempt - 1]);
              if (isCancelled()) {
                return {
                  resp,
                  data: {} as { ok?: boolean; extracted?: OCRScanResult; error?: string },
                };
              }
              continue;
            }
            return { resp, data };
          }
          return {
            resp: new Response(null, { status: 503 }),
            data: {} as { ok?: boolean; extracted?: OCRScanResult; error?: string },
          };
        };

        const buildJpegPagesBody = () => {
          const b64List = targetPages.map((p) => {
            const previewB64 = p.imageDataUrl.slice(p.imageDataUrl.indexOf(',') + 1);
            return p.ocrBase64 || previewB64;
          });
          const totalBytes = b64List.reduce((acc, s) => acc + Math.floor((s.length * 3) / 4), 0);
          const safeList =
            totalBytes > 7_400_000
              ? targetPages.map((p) => p.imageDataUrl.slice(p.imageDataUrl.indexOf(',') + 1))
              : b64List;
          return {
            pages: safeList.map((dataBase64) => ({ mimeType: 'image/jpeg', dataBase64 })),
            mode: scanIntent,
          };
        };

        let resp: Response;
        let data: { ok?: boolean; extracted?: OCRScanResult; error?: string } = {};

        if (pdfFile && targetPages.every((p) => p.isPdfPage)) {
          const pdfBase64 = await fileToBase64(pdfFile);
          ({ resp, data } = await postScan({
            mimeType: 'application/pdf',
            dataBase64: pdfBase64,
            mode: scanIntent,
          }));
          if (isCancelled()) return;
          if ((!resp.ok || !data.extracted) && targetPages.length > 0) {
            const fallbackAttempt = await postScan(buildJpegPagesBody());
            if (isCancelled()) return;
            if (fallbackAttempt.resp.ok && fallbackAttempt.data.extracted) {
              resp = fallbackAttempt.resp;
              data = fallbackAttempt.data;
            }
          }
        } else {
          ({ resp, data } = await postScan(buildJpegPagesBody()));
          if (isCancelled()) return;
        }

        if (!resp.ok || !data.extracted) {
          setOcrSucceeded(false);
          setOcrNotice(
            data.error ||
              'AI fallback could not extract fields automatically. Your scanned copy is ready — enter any details manually to save.'
          );
          return;
        }
        removeOfflineSyncItem(`letter-ai-scan-${fileName || 'draft'}`);
        setOcrSucceeded(true);
        setScanMethodLabel('ai');
        applyExtractedResult(data.extracted);
      } catch (err) {
        if (
          isCancelled() ||
          (controller.signal.aborted && err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        enqueueOfflineSyncItem({
          id: `letter-ai-scan-${fileName || 'draft'}`,
          kind: 'letter_ai_scan',
          label: fileName ? `Hospital letter AI scan (${fileName})` : 'Hospital letter AI scan',
        });
        setOcrSucceeded(false);
        setOcrNotice(
          describeNetworkError(
            err,
            'Could not reach the AI fallback reader right now. Your scanned copy is ready — fill in the appointment details manually.'
          )
        );
      } finally {
        if (ocrAbortRef.current === controller) {
          ocrAbortRef.current = null;
        }
        if (mountedRef.current && ocrSessionRef.current === sessionId) {
          setScanning(false);
          setScanProgressText('');
        }
      }
    },
    [applyExtractedResult, cancelPendingOcr, fileName, scanIntent]
  );

  const runOfflineLetterOcr = useCallback(
    async (
      targetPages: ScannedPageDraft[],
      opts?: { pdfFile?: File | null; firstPageCanvas?: HTMLCanvasElement | null }
    ) => {
      cancelPendingOcr();
      const sessionId = ocrSessionRef.current;
      const isCancelled = () =>
        !mountedRef.current || !openRef.current || ocrSessionRef.current !== sessionId;

      setScanning(true);
      setScanProgressText(
        targetPages.length > 1
          ? `Reading ${targetPages.length} pages offline (0 AI quota)…`
          : 'Reading letter offline (0 AI quota)…'
      );
      setOcrNotice('');
      setConfidenceNote('');
      try {
        const { scanHospitalLetterOffline } = await import('../utils/offlineOcr');
        const pageSources = targetPages.map((p, idx) => ({
          canvas: idx === 0 && opts?.firstPageCanvas ? opts.firstPageCanvas : undefined,
          dataUrl: p.imageDataUrl,
        }));
        const { result, usedPdfTextLayer } = await scanHospitalLetterOffline(
          {
            file: opts?.pdfFile || undefined,
            pages: pageSources,
          },
          (info) => {
            if (isCancelled()) return;
            const pct = Math.max(0, Math.min(100, Math.round(info.progress * 100)));
            setScanProgressText(
              pct > 0 ? `${info.status} (${pct}%)…` : `${info.status}…`
            );
          },
          scanIntent
        );
        if (isCancelled()) return;
        setScanMethodLabel(usedPdfTextLayer ? 'offline-pdf' : 'offline-ocr');
        applyExtractedResult(result);

        const foundUseful = Boolean(
          result.letterDate ||
            result.startDate ||
            result.hospital ||
            result.department ||
            result.referenceNumber
        );
        const foundExpectedDate =
          scanIntent === 'archive'
            ? Boolean(result.letterDate || result.startDate)
            : Boolean(result.startDate);
        if (foundUseful) {
          setOcrSucceeded(true);
          if (!foundExpectedDate) {
            setOcrNotice(
              scanIntent === 'archive'
                ? 'Letter text read offline, but no letter date stood out. Enter the printed date manually or tap "Scan with AI fallback".'
                : 'Letter text read offline, but no appointment date stood out. Enter the date manually or tap "Scan with AI fallback".'
            );
          }
        } else {
          setOcrSucceeded(false);
          setOcrNotice(
            'Offline reader could not pick out the letter details cleanly. Fill in the fields manually or tap "Scan with AI fallback".'
          );
        }
      } catch (err) {
        if (isCancelled()) return;
        setOcrSucceeded(false);
        setOcrNotice(
          err instanceof Error
            ? `${err.message} Tap "Scan with AI fallback" or fill in details manually.`
            : 'Could not read letter offline. Tap "Scan with AI fallback" or fill in details manually.'
        );
      } finally {
        if (mountedRef.current && ocrSessionRef.current === sessionId) {
          setScanning(false);
          setScanProgressText('');
        }
      }
    },
    [applyExtractedResult, cancelPendingOcr, scanIntent]
  );

  const appendOfflineOcrForNewPages = useCallback(
    async (newPages: ScannedPageDraft[], startPageNumber: number) => {
      if (newPages.length === 0) return;
      cancelPendingOcr();
      const sessionId = ocrSessionRef.current;
      const isCancelled = () =>
        !mountedRef.current || !openRef.current || ocrSessionRef.current !== sessionId;

      setScanning(true);
      setScanProgressText(
        newPages.length > 1
          ? `Indexing ${newPages.length} added pages offline…`
          : `Indexing page ${startPageNumber} offline…`
      );
      try {
        const { extractTextFromLetterPagesOffline } = await import('../utils/offlineOcr');
        const extraText = await extractTextFromLetterPagesOffline(
          newPages.map((p) => ({ dataUrl: p.imageDataUrl })),
          startPageNumber,
          (info) => {
            if (isCancelled()) return;
            const pct = Math.max(0, Math.min(100, Math.round(info.progress * 100)));
            setScanProgressText(pct > 0 ? `${info.status} (${pct}%)…` : `${info.status}…`);
          }
        );
        if (isCancelled()) return;
        if (extraText) {
          setSearchableText((prev) =>
            [prev.trim(), extraText].filter(Boolean).join('\n\n').slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX)
          );
        }
      } catch {
        // Keep newly attached page images even if OCR text extraction yielded nothing
      } finally {
        if (mountedRef.current && ocrSessionRef.current === sessionId) {
          setScanning(false);
          setScanProgressText('');
        }
      }
    },
    [cancelPendingOcr]
  );

  const handleRetryOcr = useCallback(() => {
    if (scanning || pages.length === 0) return;
    void runOfflineLetterOcr(pages, { pdfFile: lastPdfFileRef.current });
  }, [pages, runOfflineLetterOcr, scanning]);

  const handleTriggerAiFallback = useCallback(async () => {
    if (scanning || pages.length === 0) return;
    if (isNavigatorOffline()) {
      setOcrNotice(
        'AI fallback requires an internet connection. Offline OCR and manual editing stay available.'
      );
      return;
    }
    await runServerOcr(pages, lastPdfFileRef.current);
  }, [pages, runServerOcr, scanning]);

  const selectableMembers = profiles.filter((p) => isSelectablePillRole(p.role));

  const isMemberQuickSelected = (profileId: string, profileName: string) => {
    if (memberIds.includes(profileId)) return true;
    const clean = profileName.trim().toLowerCase();
    return Boolean(clean && patientName.trim().toLowerCase() === clean);
  };

  const handleQuickMemberSelect = (profileId: string, profileName: string) => {
    memberSelectedManuallyRef.current = true;
    const alreadySelected = isMemberQuickSelected(profileId, profileName);
    if (alreadySelected) {
      setMemberIds((prev) => prev.filter((id) => id !== profileId));
      setPatientName((prev) =>
        prev.trim().toLowerCase() === profileName.trim().toLowerCase() ? '' : prev
      );
    } else {
      setMemberIds([profileId]);
      setPatientName(profileName);
    }
  };

  const renderQuickMemberButtons = (compact = false) => {
    if (attachToEvent || selectableMembers.length === 0) return null;
    return (
      <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
        <div
          className={`flex items-center ${compact ? 'justify-between' : 'justify-center gap-2'} text-xs`}
        >
          <span className="font-medium text-stone-700 dark:text-stone-300">
            Assign to family member
          </span>
          {patientName && compact && (
            <span className="text-stone-500 dark:text-stone-400 truncate max-w-[50%]">
              {patientName}
            </span>
          )}
        </div>
        <div
          className={`flex flex-wrap gap-2 ${compact ? '' : 'justify-center'}`}
          role="group"
          aria-label="Assign letter to family member"
        >
          {selectableMembers.map((p) => {
            const active = isMemberQuickSelected(p.id, p.name);
            const dotHex = resolveMemberColorHex(p.color);
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleQuickMemberSelect(p.id, p.name)}
                className={`inline-flex items-center gap-2 px-3 py-1.5 min-h-[38px] rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-brand-800 dark:bg-gold-400 text-white dark:text-brand-950 border-brand-800 dark:border-gold-400 shadow-xs'
                    : 'bg-white dark:bg-[#111A2B] text-stone-700 dark:text-stone-200 border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    active ? 'ring-1 ring-white/70 dark:ring-brand-950/40' : ''
                  }`}
                  style={{ backgroundColor: dotHex }}
                />
                <span>{p.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const processSelectedFiles = async (
    fileList: FileList | File[],
    mode: 'replace' | 'append' = 'replace'
  ) => {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;
    setCaptureError('');
    if (mode === 'replace') {
      setOcrNotice('');
    }

    const basePages = mode === 'append' ? pagesRef.current : [];
    const remainingCapacity = LIMITS.LETTER_STORED_PAGES_MAX - basePages.length;
    if (remainingCapacity <= 0) {
      setCaptureError(`A letter can store up to ${LIMITS.LETTER_STORED_PAGES_MAX} pages.`);
      return;
    }

    // Validate all picked files upfront before decoding
    for (const file of incoming) {
      const mime = resolveLetterMimeType(file);
      if (mime === 'image/heic') {
        setCaptureError(
          'HEIC/HEIF photos aren’t supported directly. Tap "Use camera" above, or switch your phone camera format to JPG (Most Compatible).'
        );
        return;
      }
      if (!ALLOWED_LETTER_MIME_TYPES.has(mime)) {
        setCaptureError('Please choose JPG, PNG, WebP photos or PDF letters.');
        return;
      }
      if (file.size === 0) {
        setCaptureError('One of the selected files appears empty. Please choose another file.');
        return;
      }
      const isPdf = mime === 'application/pdf';
      const maxBytes = isPdf ? MAX_LETTER_UPLOAD_BYTES : MAX_LETTER_IMAGE_UPLOAD_BYTES;
      if (file.size > maxBytes) {
        setCaptureError(
          isPdf
            ? 'PDF is larger than 8 MB. Please upload a smaller PDF.'
            : 'Photo is larger than 20 MB. Please choose a smaller image.'
        );
        return;
      }
    }

    setPreparing(true);
    setPreparingText('Preparing compressed letter copy...');
    try {
      const isSingleImageReplace =
        mode === 'replace' &&
        incoming.length === 1 &&
        resolveLetterMimeType(incoming[0]) !== 'application/pdf' &&
        enhancePhotos;

      if (isSingleImageReplace) {
        const file = incoming[0];
        const maxDim = getRecommendedScanMaxDim();
        const canvas = await loadImageFileToCanvas(file, maxDim);
        const cleanName = file.name.slice(0, LIMITS.LETTER_FILENAME_MAX) || 'appointment-letter.jpg';
        setFileName(cleanName);
        setReportedPageCount(1);
        lastPdfFileRef.current = null;
        setEnhancePageIdx(null);
        setScanCorners(undefined);
        setScanFilter('clean-colour');
        replaceSourceCanvas(canvas);
        setOcrAlreadyRun(false);
        setPreparing(false);
        setStage('enhance');
        return;
      }

      const newlyBuilt: ScannedPageDraft[] = [];
      let totalSourcePages = 0;
      let firstNonPdfCanvas: HTMLCanvasElement | null = null;
      let firstSinglePdfFile: File | null = null;
      let truncatedNotice = '';

      for (let fIdx = 0; fIdx < incoming.length; fIdx++) {
        const slotsLeft = remainingCapacity - newlyBuilt.length;
        if (slotsLeft <= 0) {
          truncatedNotice = `Saved the first ${LIMITS.LETTER_STORED_PAGES_MAX} pages (limit reached).`;
          break;
        }

        const file = incoming[fIdx];
        const mime = resolveLetterMimeType(file);
        if (mime === 'application/pdf') {
          const rendered = await renderPdfPagesToJpegs(file, slotsLeft, (p, total) => {
            setPreparingText(`Rendering PDF page ${p} of ${total}…`);
          });
          totalSourcePages += rendered.pageCount;
          if (rendered.pageCount > slotsLeft) {
            truncatedNotice = `This PDF has ${rendered.pageCount} pages; up to ${LIMITS.LETTER_STORED_PAGES_MAX} page images can be stored per letter.`;
          }
          if (mode === 'replace' && incoming.length === 1) {
            firstSinglePdfFile = file;
          }
          for (const url of rendered.pageDataUrls) {
            newlyBuilt.push({
              id: makeSafeId('pg'),
              imageDataUrl: url,
              ocrBase64: url.slice(url.indexOf(',') + 1),
              isPdfPage: true,
              hasAppliedFilter: false,
              filter: 'original',
            });
          }
        } else {
          setPreparingText(
            incoming.length > 1
              ? `Compressing page ${fIdx + 1} of ${incoming.length}…`
              : 'Preparing compressed letter copy...'
          );
          const canvas = await loadImageFileToCanvas(file, getRecommendedScanMaxDim());
          let keepCanvas = false;
          try {
            const { imageDataUrl: preview, ocrBase64 } =
              await canvasToCompressedJpegWithOcrAsync(canvas);
            newlyBuilt.push({
              id: makeSafeId('pg'),
              imageDataUrl: preview,
              ocrBase64,
              isPdfPage: false,
              hasAppliedFilter: false,
              filter: 'clean-colour',
            });
            totalSourcePages += 1;
            if (mode === 'replace' && fIdx === 0 && incoming.length === 1) {
              firstNonPdfCanvas = canvas;
              keepCanvas = true;
            }
          } finally {
            if (!keepCanvas) {
              releaseCanvas(canvas);
            }
          }
        }
      }

      if (newlyBuilt.length === 0) {
        if (firstNonPdfCanvas) releaseCanvas(firstNonPdfCanvas);
        setPreparing(false);
        return;
      }

      if (mode === 'replace') {
        const cleanName =
          incoming[0].name.slice(0, LIMITS.LETTER_FILENAME_MAX) || 'appointment-letter.jpg';
        setFileName(cleanName);
        setReportedPageCount(Math.max(newlyBuilt.length, totalSourcePages));
        lastPdfFileRef.current = firstSinglePdfFile;
        replaceSourceCanvas(
          firstNonPdfCanvas && !isMobileConstrainedDevice() ? firstNonPdfCanvas : null
        );
        setPages(newlyBuilt);
        setActivePageIdx(0);
        setStage('review');
        setPreparing(false);
        setOcrAlreadyRun(true);
        if (truncatedNotice) setOcrNotice(truncatedNotice);
        await runOfflineLetterOcr(newlyBuilt, {
          pdfFile: firstSinglePdfFile,
          firstPageCanvas: firstNonPdfCanvas,
        });
        if (firstNonPdfCanvas && isMobileConstrainedDevice()) {
          releaseCanvas(firstNonPdfCanvas);
        }
      } else {
        const combined = [...basePages, ...newlyBuilt];
        lastPdfFileRef.current = null;
        setPages(combined);
        setReportedPageCount((prev) => Math.max(prev + totalSourcePages, combined.length));
        setActivePageIdx(basePages.length);
        setStage('review');
        setPreparing(false);
        if (truncatedNotice) setOcrNotice(truncatedNotice);
        await appendOfflineOcrForNewPages(newlyBuilt, basePages.length + 1);
      }
    } catch (err) {
      setPreparing(false);
      setCaptureError(err instanceof Error ? err.message : 'Could not open selected files.');
    }
  };

  const handleOpenWebcam = async (append = false) => {
    setCaptureError('');
    if (append && pagesRef.current.length >= LIMITS.LETTER_STORED_PAGES_MAX) {
      setCaptureError(`A letter can store up to ${LIMITS.LETTER_STORED_PAGES_MAX} pages.`);
      return;
    }
    setCameraAppendMode(append);

    if (isNativePlatform()) {
      try {
        const file = await captureNativePhotoFile('hospital-letter');
        if (file) {
          void triggerHaptic('light');
          await processSelectedFiles([file], append ? 'append' : 'replace');
        }
      } catch (err) {
        setCaptureError(
          err instanceof Error
            ? err.message
            : 'Could not open the device camera. Try "Choose photo or PDF" instead.'
        );
      }
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      mobileCameraInputRef.current?.click();
      return;
    }
    const camSession = ++cameraSessionRef.current;
    try {
      const mobile = isMobileConstrainedDevice();
      const isPortrait =
        typeof window !== 'undefined' && window.innerHeight >= window.innerWidth;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: mobile
            ? isPortrait
              ? { ideal: 960, max: 1200 }
              : { ideal: 1280, max: 1600 }
            : { ideal: 1280 },
          height: mobile
            ? isPortrait
              ? { ideal: 1280, max: 1600 }
              : { ideal: 960, max: 1200 }
            : { ideal: 960 },
        },
        audio: false,
      });
      if (!mountedRef.current || !openRef.current || camSession !== cameraSessionRef.current) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      streamRef.current = stream;
      setCameraVideoDims(null);
      setStage('camera');
    } catch {
      if (!mountedRef.current || !openRef.current || camSession !== cameraSessionRef.current) {
        return;
      }
      setCaptureError(
        'Camera permission was declined or unavailable in this browser. Try "Choose photo or PDF" or "Device camera" instead.'
      );
    }
  };

  const handleSnapWebcam = async () => {
    if (!videoRef.current) return;
    setPreparing(true);
    setPreparingText('Preparing captured page...');
    setCaptureError('');
    const append = cameraAppendMode;
    try {
      const maxDim = getRecommendedScanMaxDim();
      const canvas = captureVideoFrameToCanvas(videoRef.current, maxDim);
      stopCamera();

      if (!append) {
        const stamp = getTodayISO();
        setFileName(`hospital-letter-${stamp}.jpg`);
        setReportedPageCount(1);
        lastPdfFileRef.current = null;
      }

      if (enhancePhotos && !append) {
        setEnhancePageIdx(null);
        setScanCorners(undefined);
        setScanFilter('clean-colour');
        replaceSourceCanvas(canvas);
        setOcrAlreadyRun(false);
        setPreparing(false);
        setStage('enhance');
      } else {
        try {
          const { imageDataUrl: preview, ocrBase64 } =
            await canvasToCompressedJpegWithOcrAsync(canvas);
          const draftPage: ScannedPageDraft = {
            id: makeSafeId('pg'),
            imageDataUrl: preview,
            ocrBase64,
            isPdfPage: false,
            hasAppliedFilter: false,
            filter: 'clean-colour',
          };

          if (append) {
            releaseCanvas(canvas);
            const prevPages = pagesRef.current;
            const nextPages = [...prevPages, draftPage].slice(0, LIMITS.LETTER_STORED_PAGES_MAX);
            setPages(nextPages);
            setReportedPageCount((prev) => Math.max(prev + 1, nextPages.length));
            setActivePageIdx(nextPages.length - 1);
            setStage('review');
            setPreparing(false);
            await appendOfflineOcrForNewPages([draftPage], prevPages.length + 1);
          } else {
            const nextPages = [draftPage];
            setPages(nextPages);
            setActivePageIdx(0);
            setStage('review');
            setPreparing(false);
            setOcrAlreadyRun(true);
            await runOfflineLetterOcr(nextPages, { firstPageCanvas: canvas });
            if (isMobileConstrainedDevice()) {
              releaseCanvas(canvas);
              replaceSourceCanvas(null);
            } else {
              replaceSourceCanvas(canvas);
            }
          }
        } catch (encodeErr) {
          releaseCanvas(canvas);
          throw encodeErr;
        }
      }
    } catch (err) {
      setPreparing(false);
      setCaptureError(err instanceof Error ? err.message : 'Could not capture frame from camera.');
    }
  };

  const handleSkipEnhance = async () => {
    const active = sourceCanvasRef.current;
    if (!isUsableCanvas(active)) {
      setStage(pagesRef.current.length > 0 ? 'review' : 'capture');
      return;
    }
    setPreparing(true);
    setPreparingText('Compressing page...');
    try {
      const { imageDataUrl: preview, ocrBase64 } =
        await canvasToCompressedJpegWithOcrAsync(active);
      const idxToUpdate = enhancePageIdx;
      const existing = idxToUpdate !== null ? pagesRef.current[idxToUpdate] : undefined;
      const updatedDraft: ScannedPageDraft = {
        id: existing?.id || makeSafeId('pg'),
        imageDataUrl: preview,
        ocrBase64,
        isPdfPage: false,
        hasAppliedFilter: existing?.hasAppliedFilter ?? false,
        filter: existing?.filter ?? 'clean-colour',
      };

      const nextPages =
        idxToUpdate !== null && idxToUpdate >= 0 && idxToUpdate < pagesRef.current.length
          ? pagesRef.current.map((p, i) => (i === idxToUpdate ? updatedDraft : p))
          : [updatedDraft];

      setPages(nextPages);
      setActivePageIdx(idxToUpdate !== null ? idxToUpdate : 0);
      setEnhancePageIdx(null);
      setStage('review');
      setPreparing(false);
      if (!ocrSucceeded) {
        setOcrAlreadyRun(true);
        await runOfflineLetterOcr(nextPages, {
          firstPageCanvas: nextPages.length === 1 ? active : null,
        });
      }
      if (isMobileConstrainedDevice() || nextPages.length > 1) {
        replaceSourceCanvas(null);
      }
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Could not prepare that photo.');
      setStage(pagesRef.current.length > 0 ? 'review' : 'capture');
      setPreparing(false);
    }
  };

  const handleApplyEnhance = async (result: {
    imageDataUrl: string;
    ocrBase64: string;
    corners: QuadCorners;
    filter: ScanFilterMode;
    rescan: boolean;
  }) => {
    const idxToUpdate = enhancePageIdx;
    const existing = idxToUpdate !== null ? pagesRef.current[idxToUpdate] : undefined;
    const updatedDraft: ScannedPageDraft = {
      id: existing?.id || makeSafeId('pg'),
      imageDataUrl: result.imageDataUrl,
      ocrBase64: result.ocrBase64,
      isPdfPage: false,
      hasAppliedFilter: Boolean(existing?.hasAppliedFilter || result.filter !== 'original'),
      corners: result.corners,
      filter: result.filter,
    };

    const nextPages =
      idxToUpdate !== null && idxToUpdate >= 0 && idxToUpdate < pagesRef.current.length
        ? pagesRef.current.map((p, i) => (i === idxToUpdate ? updatedDraft : p))
        : [updatedDraft];

    setPages(nextPages);
    setActivePageIdx(idxToUpdate !== null ? idxToUpdate : 0);
    setEnhancePageIdx(null);
    setScanCorners(result.corners);
    setScanFilter(result.filter);
    if (isMobileConstrainedDevice() || nextPages.length > 1) {
      replaceSourceCanvas(null);
    }
    setStage('review');
    if (result.rescan || !ocrSucceeded) {
      setOcrAlreadyRun(true);
      await runOfflineLetterOcr(nextPages, { pdfFile: lastPdfFileRef.current });
    }
  };

  const handleReopenEnhance = async () => {
    const current = pagesRef.current[activePageIdx];
    if (!current || current.isPdfPage) return;
    setEnhancePageIdx(activePageIdx);

    if (pagesRef.current.length === 1 && isUsableCanvas(sourceCanvasRef.current)) {
      setScanCorners(current.corners);
      setScanFilter(current.filter);
      setStage('enhance');
      return;
    }

    setReopeningEnhance(true);
    setCaptureError('');
    try {
      const canvas = await loadDataUrlToCanvas(current.imageDataUrl, getRecommendedScanMaxDim());
      replaceSourceCanvas(canvas);
      setScanCorners(undefined);
      // Avoid double-bleaching when reloading an already-enhanced compressed preview
      setScanFilter(current.hasAppliedFilter ? 'original' : current.filter);
      setStage('enhance');
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Could not open straighten tool for this image.'
      );
    } finally {
      setReopeningEnhance(false);
    }
  };

  const handleRemoveDraftPage = (idxToRemove: number) => {
    if (pages.length <= 1) return;
    const next = pages.filter((_, idx) => idx !== idxToRemove);
    setPages(next);
    setReportedPageCount((prev) => Math.max(next.length, prev - 1));
    setActivePageIdx((prev) => Math.min(prev, next.length - 1));
  };

  const handleMoveDraftPage = (idx: number, direction: -1 | 1) => {
    const target = idx + direction;
    if (target < 0 || target >= pages.length) return;
    const next = [...pages];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setPages(next);
    setActivePageIdx(target);
  };

  const handleAddCheckItem = () => {
    const text = newCheckItem.trim().slice(0, LIMITS.CHECKLIST_TEXT_MAX);
    if (!text || checklist.length >= LIMITS.CHECKLIST_MAX) return;
    setChecklist((prev) => [...prev, { id: makeSafeId('chk'), text, done: false }]);
    setNewCheckItem('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setCaptureError('');
    if (pages.length === 0 || !pages[0]?.imageDataUrl) {
      setCaptureError('Please scan or upload a letter first.');
      return;
    }

    const cleanTitle =
      title.trim() ||
      attachToEvent?.title ||
      (addToCalendar ? 'Hospital Appointment Letter' : 'Hospital Letter');
    if (!attachToEvent && addToCalendar && !startDate) {
      setCaptureError('Enter the appointment date to add it to your calendar, or switch to Archive only.');
      return;
    }

    const finalChecklist = newCheckItem.trim()
      ? [
          ...checklist,
          { id: makeSafeId('chk'), text: newCheckItem.trim().slice(0, LIMITS.CHECKLIST_TEXT_MAX), done: false },
        ].slice(0, LIMITS.CHECKLIST_MAX)
      : checklist;

    const effectivePatientName =
      patientName.trim() ||
      profiles
        .filter((p) => memberIds.includes(p.id))
        .map((p) => p.name)
        .join(', ');

    const letterDraft = {
      title: cleanTitle,
      fileName,
      pageCount: Math.max(pages.length, reportedPageCount),
      imageDataUrl: pages[0].imageDataUrl,
      extraPages: pages.slice(1).map((p) => p.imageDataUrl),
      patientName: effectivePatientName.slice(0, LIMITS.LETTER_PATIENT_MAX),
      hospital: hospital.trim(),
      department: department.trim(),
      appointmentDate: startDate.trim(),
      letterDate: letterDate.trim(),
      letterCategory,
      referenceNumber: referenceNumber.trim(),
      contactPhone: contactPhone.trim(),
      extractedSummary: extractedSummary.trim(),
      searchableText: searchableText.trim(),
    };

    setSaving(true);
    try {
      if (attachToEvent) {
        const letterId = await attachLetterToEvent(attachToEvent.id, letterDraft);
        onSaved?.({ eventId: attachToEvent.id, letterId });
      } else if (addToCalendar) {
        const res = await saveEventWithLetter(
          {
            title: cleanTitle,
            category: 'health',
            startDate,
            endDate: startDate,
            allDay,
            startTime: allDay ? '' : startTime,
            endTime: allDay ? '' : endTime,
            memberIds,
            location: location.trim(),
            clinician: clinician.trim(),
            recurrence: 'none',
            birthYear: null,
            childcareNeeded: false,
            checklist: finalChecklist,
            referenceNumber: referenceNumber.trim(),
            notes: notes.trim(),
          },
          letterDraft
        );
        onSaved?.(res);
      } else {
        const letterId = await saveLetterOnly(letterDraft);
        onSaved?.({ letterId });
      }
      replaceSourceCanvas(null);
      onClose();
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Could not save letter.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const activePage = pages[activePageIdx] || pages[0] || null;
  const activeSizeKB = activePage ? estimateDataUrlKB(activePage.imageDataUrl) : 0;
  const totalSizeKB = pages.reduce((acc, p) => acc + estimateDataUrlKB(p.imageDataUrl), 0);
  const canAppendMore = pages.length < LIMITS.LETTER_STORED_PAGES_MAX;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="letter-scanner-title"
    >
      <div
        className="fixed inset-0 bg-stone-950/50 backdrop-blur-[2px]"
        onClick={() => {
          stopCamera();
          onClose();
        }}
        aria-hidden="true"
      />

      <div
        className={`relative z-10 w-full bg-white dark:bg-[#152036] sm:border border-[#E6DFCC] dark:border-[#283A5C] sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl ${
          stage === 'camera'
            ? 'h-dvh pt-safe sm:pt-0 sm:h-[90dvh] sm:max-h-[900px] sm:max-w-5xl'
            : 'h-dvh pt-safe pb-safe sm:pt-0 sm:pb-0 sm:h-auto sm:max-h-[calc(92dvh-var(--safe-top))] sm:max-w-5xl'
        }`}
      >
        {/* Header */}
        <div
          className={`px-4 sm:px-6 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-4 shrink-0 ${
            stage === 'camera' ? 'h-12 sm:h-13' : 'h-14'
          }`}
        >
          <div className="min-w-0">
            <h2
              id="letter-scanner-title"
              className="font-display text-base font-bold text-stone-900 dark:text-stone-100 truncate"
            >
              {attachToEvent
                ? `Attach letter to "${attachToEvent.title}"`
                : scanIntent === 'archive'
                  ? 'Archive hospital letter'
                  : 'Scan hospital appointment letter'}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {stage === 'review' && activePage && !activePage.isPdfPage && (
              <button
                type="button"
                disabled={reopeningEnhance || scanning}
                onClick={() => void handleReopenEnhance()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-brand-800 dark:text-gold-400 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {reopeningEnhance ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Crop className="w-3.5 h-3.5" />
                )}
                Adjust scan
              </button>
            )}
            {stage === 'review' && (
              <button
                type="button"
                onClick={resetAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Rescan
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              aria-label="Close scanner"
              className="p-2 text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          className={
            stage === 'camera'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden bg-stone-950'
              : 'flex-1 overflow-y-auto'
          }
        >
          <ScannerErrorBoundary
            onReset={resetAll}
            onClose={() => {
              stopCamera();
              onClose();
            }}
          >
          {/* Direct phone rear camera fallback input (mounted across all stages) */}
          <input
            ref={mobileCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              if (e.target.files?.length) {
                void processSelectedFiles(
                  e.target.files,
                  cameraAppendMode ? 'append' : 'replace'
                );
              }
              e.target.value = '';
            }}
            className="hidden"
          />
          {stage === 'capture' && (
            <div className="p-6 sm:p-10 max-w-2xl mx-auto space-y-6">
              {!attachToEvent && (
                <div className="flex justify-center">
                  <div className="inline-flex p-1 bg-[#F4EFE0] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setScanIntent('appointment');
                        setAddToCalendar(true);
                        setLetterCategory('appointment');
                      }}
                      className={`px-3.5 py-2 min-h-[36px] rounded-lg font-medium transition-colors whitespace-nowrap ${
                        scanIntent === 'appointment'
                          ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                          : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                      }`}
                    >
                      Appointment letter
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setScanIntent('archive');
                        setAddToCalendar(false);
                        setLetterCategory((prev) => (prev === 'appointment' ? 'clinical' : prev));
                      }}
                      className={`px-3.5 py-2 min-h-[36px] rounded-lg font-medium transition-colors whitespace-nowrap ${
                        scanIntent === 'archive'
                          ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
                          : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                      }`}
                    >
                      Archive other letter
                    </button>
                  </div>
                </div>
              )}

              {renderQuickMemberButtons(false)}

              <div className="space-y-1.5 text-center">
                <h3 className="font-display text-xl font-bold text-stone-900 dark:text-stone-100">
                  {scanIntent === 'archive'
                    ? 'Photograph or upload a hospital letter for your records'
                    : 'Photograph or upload an appointment letter'}
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400">
                  {scanIntent === 'archive'
                    ? 'Store clinic letters, test results, referrals, and discharge summaries in letter-date order without adding a calendar event.'
                    : 'We read the date, time, clinic, reference number, and prep notes into your calendar and keep a compressed copy synced with your household.'}
                </p>
              </div>

              {captureError && (
                <div className="flex items-start gap-2.5 text-sm text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-4 py-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{captureError}</span>
                </div>
              )}

              {/* Drop zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    void processSelectedFiles(e.dataTransfer.files, 'replace');
                  }
                }}
                className={`border-2 border-dashed rounded-2xl p-8 sm:p-10 text-center space-y-5 transition-colors ${
                  isDragging
                    ? 'border-brand-600 bg-brand-50/50 dark:bg-brand-950/25'
                    : 'border-[#D8D0C3] dark:border-[#3D362E] bg-[#FDFBF5] dark:bg-[#111A2B]'
                }`}
              >
                {preparing ? (
                  <div className="py-6 flex flex-col items-center gap-3 text-stone-600 dark:text-stone-300">
                    <Loader2 className="w-7 h-7 animate-spin text-brand-700 dark:text-brand-400" />
                    <p className="text-sm font-medium">{preparingText}</p>
                  </div>
                ) : (
                  <>
                    <div className="mx-auto w-12 h-12 rounded-2xl bg-[#EFE9DF] dark:bg-[#223250] flex items-center justify-center text-brand-800 dark:text-brand-300">
                      <FileText className="w-6 h-6" />
                    </div>

                    <div className="space-y-1">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                        Drop JPG, PNG, WebP photos or a PDF here (up to {LIMITS.LETTER_STORED_PAGES_MAX} pages)
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400">
                        Select multiple page photos at once or add extra pages after · Processed in memory
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                      {/* Multi-select file picker */}
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void processSelectedFiles(e.target.files, 'replace');
                          }
                          e.target.value = '';
                        }}
                        className="hidden"
                      />

                      {/* In-app resolution-capped camera (primary on mobile to prevent OS tab reloads) */}
                      <button
                        type="button"
                        onClick={() => void handleOpenWebcam(false)}
                        className="sm:order-2 inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 sm:text-stone-800 sm:dark:text-stone-100 sm:bg-white sm:dark:bg-[#1C2A45] sm:border sm:border-[#DAD1BA] sm:dark:border-[#33486E] sm:hover:bg-[#F4EFE0] sm:dark:hover:bg-[#223250] rounded-xl transition-colors"
                      >
                        <Camera className="w-4 h-4 sm:hidden" />
                        <Video className="w-4 h-4 hidden sm:block" />
                        Use camera
                      </button>

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="sm:order-1 inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-sm font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] sm:text-white sm:bg-brand-700 sm:hover:bg-brand-800 sm:dark:bg-brand-600 sm:dark:hover:bg-brand-500 sm:border-transparent rounded-xl transition-colors"
                      >
                        <Upload className="w-4 h-4" />
                        Choose photos or PDF
                      </button>

                      {/* Native device camera app fallback on mobile web */}
                      {!isNativePlatform() && (
                        <button
                          type="button"
                          onClick={() => {
                            setCameraAppendMode(false);
                            mobileCameraInputRef.current?.click();
                          }}
                          className="sm:hidden inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white underline underline-offset-2"
                        >
                          Or open device camera app
                        </button>
                      )}
                    </div>

                    {!isNativePlatform() && (
                      <p className="sm:hidden text-[11px] text-stone-500 dark:text-stone-400">
                        Tip: “Use camera” stays inside the app and uses much less memory on phones.
                      </p>
                    )}

                    <label className="inline-flex items-center justify-center gap-2 text-xs text-stone-600 dark:text-stone-400 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={enhancePhotos}
                        onChange={(e) => setEnhancePhotos(e.target.checked)}
                        className="w-4 h-4 rounded accent-brand-700"
                      />
                      <span>Straighten &amp; enhance single-photo scans before reading</span>
                    </label>
                  </>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-stone-600 dark:text-stone-400">
                <div className="bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] rounded-xl p-3.5">
                  <p className="font-medium text-stone-900 dark:text-stone-100 mb-0.5">Multi-page ready</p>
                  Upload multiple photos, add pages with the camera, or scan multi-page PDFs (up to {LIMITS.LETTER_STORED_PAGES_MAX} pages).
                </div>
                <div className="bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] rounded-xl p-3.5">
                  <p className="font-medium text-stone-900 dark:text-stone-100 mb-0.5">Word-searchable</p>
                  All pages are read so you can search words and clinic details in your archive.
                </div>
                <div className="bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] rounded-xl p-3.5">
                  <p className="font-medium text-stone-900 dark:text-stone-100 mb-0.5">Private to household</p>
                  Compressed JPEG copies sync only with members of your household.
                </div>
              </div>
            </div>
          )}

          {stage === 'camera' && (() => {
            const fitByHeight =
              cameraVideoDims && cameraStageDims
                ? cameraStageDims.w / cameraStageDims.h >= cameraVideoDims.w / cameraVideoDims.h
                : true;
            const exactFrameBox =
              cameraVideoDims && cameraStageDims
                ? fitByHeight
                  ? {
                      width: `${Math.round((cameraStageDims.h * cameraVideoDims.w) / cameraVideoDims.h)}px`,
                      height: `${Math.round(cameraStageDims.h)}px`,
                    }
                  : {
                      width: `${Math.round(cameraStageDims.w)}px`,
                      height: `${Math.round((cameraStageDims.w * cameraVideoDims.h) / cameraVideoDims.w)}px`,
                    }
                : undefined;

            const syncVideoDims = (el: HTMLVideoElement | null) => {
              if (!el || !el.videoWidth || !el.videoHeight) return;
              setCameraVideoDims((prev) =>
                prev && prev.w === el.videoWidth && prev.h === el.videoHeight
                  ? prev
                  : { w: el.videoWidth, h: el.videoHeight }
              );
            };

            return (
              <div className="flex-1 min-h-0 w-full h-full flex flex-col cam-landscape-row bg-stone-950">
                {/* Full-height uncropped live camera feed */}
                <div className="flex-1 min-h-0 min-w-0 relative p-1.5 sm:p-2.5 flex items-center justify-center overflow-hidden">
                  <div
                    ref={cameraStageRef}
                    className="w-full h-full flex items-center justify-center relative"
                  >
                    <div
                      style={exactFrameBox}
                      className={
                        exactFrameBox
                          ? 'relative overflow-hidden rounded-lg bg-black'
                          : 'relative w-full h-full flex items-center justify-center overflow-hidden rounded-lg bg-black'
                      }
                    >
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        onLoadedMetadata={(e) => syncVideoDims(e.currentTarget)}
                        onResize={(e) => syncVideoDims(e.currentTarget)}
                        className="w-full h-full object-contain block"
                      />
                      {/* Exact capture border matching 100% of the saved photo */}
                      {exactFrameBox && (
                        <div className="pointer-events-none absolute inset-0 border border-white/45 rounded-lg">
                          <span className="absolute top-0 left-0 w-6 h-6 border-t-[3px] border-l-[3px] border-gold-400 rounded-tl-lg" />
                          <span className="absolute top-0 right-0 w-6 h-6 border-t-[3px] border-r-[3px] border-gold-400 rounded-tr-lg" />
                          <span className="absolute bottom-0 left-0 w-6 h-6 border-b-[3px] border-l-[3px] border-gold-400 rounded-bl-lg" />
                          <span className="absolute bottom-0 right-0 w-6 h-6 border-b-[3px] border-r-[3px] border-gold-400 rounded-br-lg" />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="pointer-events-none absolute top-3 inset-x-3 flex justify-center">
                    <span className="px-3 py-1 rounded-lg bg-stone-950/75 text-[11px] font-medium text-white/95 text-center backdrop-blur-xs">
                      Full frame captured · Everything inside the yellow corners is saved
                    </span>
                  </div>
                </div>

                {/* Pinned bottom action bar (becomes a slim right rail in short landscape) */}
                <div className="cam-landscape-controls shrink-0 bg-[#111A2B] border-t border-white/10 px-4 py-3 pb-[max(0.75rem,var(--safe-bottom))] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      setStage(cameraAppendMode && pages.length > 0 ? 'review' : 'capture');
                    }}
                    className="px-4 py-2.5 min-h-[44px] text-sm font-medium text-stone-100 border border-white/20 rounded-xl hover:bg-white/10 transition-colors whitespace-nowrap"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleSnapWebcam}
                    disabled={preparing}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[46px] text-sm font-semibold text-brand-950 bg-gold-400 hover:bg-gold-300 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shadow-md"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    {preparing
                      ? 'Capturing...'
                      : cameraAppendMode
                        ? `Capture page ${pages.length + 1}`
                        : 'Capture letter'}
                  </button>
                </div>
              </div>
            );
          })()}

          {stage === 'enhance' && sourceCanvas && (
            <DocumentEnhanceStep
              sourceCanvas={sourceCanvas}
              exportMaxDim={getRecommendedScanMaxDim()}
              initialCorners={scanCorners}
              initialFilter={scanFilter}
              hasSuccessfulScan={ocrSucceeded}
              onRotate={() => {
                if (isUsableCanvas(sourceCanvasRef.current)) {
                  const rotated = rotateCanvas90(sourceCanvasRef.current, true);
                  replaceSourceCanvas(rotated);
                }
                setScanCorners(undefined);
              }}
              onBack={() => {
                if ((ocrAlreadyRun || enhancePageIdx !== null) && pages.length > 0) {
                  if (isMobileConstrainedDevice() || pages.length > 1) {
                    replaceSourceCanvas(null);
                  }
                  setEnhancePageIdx(null);
                  setStage('review');
                } else {
                  setStage('capture');
                }
              }}
              onSkip={() => void handleSkipEnhance()}
              onApply={(res) => void handleApplyEnhance(res)}
            />
          )}

          {stage === 'review' && (
            <form
              id="letter-review-form"
              onSubmit={handleSave}
              className="grid grid-cols-1 lg:grid-cols-12"
            >
              {/* Left: Multi-page Zoomable compressed scan preview & Add page controls */}
              <div className="lg:col-span-5 bg-[#F4EFE0] dark:bg-[#0D1422] border-b lg:border-b-0 lg:border-r border-[#ECE6D6] dark:border-[#223250] p-4 sm:p-5 flex flex-col gap-3">
                <input
                  ref={appendFileInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void processSelectedFiles(e.target.files, 'append');
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                <div className="flex items-center justify-between gap-2 text-xs text-stone-600 dark:text-stone-400 tabular-nums">
                  <span className="truncate">
                    {fileName} · {activeSizeKB} KB
                    {pages.length > 1
                      ? ` · Page ${activePageIdx + 1} of ${pages.length}`
                      : reportedPageCount > 1
                        ? ` · Page 1 of ${reportedPageCount}`
                        : ''}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {pages.length > 1 && (
                      <div className="inline-flex items-center bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg">
                        <button
                          type="button"
                          disabled={activePageIdx <= 0}
                          onClick={() => setActivePageIdx((i) => Math.max(0, i - 1))}
                          aria-label="Previous page"
                          className="p-1 text-stone-700 dark:text-stone-200 disabled:opacity-35"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-1.5 text-[11px] font-semibold">
                          {activePageIdx + 1}/{pages.length}
                        </span>
                        <button
                          type="button"
                          disabled={activePageIdx >= pages.length - 1}
                          onClick={() => setActivePageIdx((i) => Math.min(pages.length - 1, i + 1))}
                          aria-label="Next page"
                          className="p-1 text-stone-700 dark:text-stone-200 disabled:opacity-35"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setZoomed((z) => !z)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-stone-800 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg hover:bg-[#FDFBF5] dark:hover:bg-[#223250] shrink-0"
                    >
                      {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                      {zoomed ? 'Fit' : 'Zoom'}
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-[240px] max-h-[52dvh] overflow-auto rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white">
                  {activePage?.imageDataUrl && (
                    <img
                      src={activePage.imageDataUrl}
                      alt={`Scanned letter page ${activePageIdx + 1}`}
                      className={zoomed ? 'w-[175%] max-w-none block' : 'w-full h-auto block'}
                    />
                  )}
                </div>

                {/* Page thumbnail strip + Add extra pages bar */}
                <div className="space-y-2">
                  {pages.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {pages.map((pg, idx) => {
                        const isSelected = idx === activePageIdx;
                        return (
                          <div key={pg.id} className="relative shrink-0 group">
                            <button
                              type="button"
                              onClick={() => setActivePageIdx(idx)}
                              className={`w-12 h-16 rounded-lg overflow-hidden border-2 transition-colors bg-white block ${
                                isSelected
                                  ? 'border-brand-700 dark:border-gold-400 ring-2 ring-brand-700/20 dark:ring-gold-400/25'
                                  : 'border-[#DAD1BA] dark:border-[#33486E] opacity-80 hover:opacity-100'
                              }`}
                              title={`Page ${idx + 1}`}
                            >
                              <img
                                src={pg.imageDataUrl}
                                alt={`Page ${idx + 1}`}
                                className="w-full h-full object-cover object-top"
                              />
                              <span className="absolute bottom-0 inset-x-0 bg-stone-950/70 text-[10px] font-semibold text-white text-center leading-tight py-0.5 tabular-nums">
                                {idx + 1}
                              </span>
                            </button>
                            {pages.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveDraftPage(idx)}
                                title={`Remove page ${idx + 1}`}
                                aria-label={`Remove page ${idx + 1}`}
                                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xs opacity-90 hover:opacity-100"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canAppendMore || preparing || scanning}
                        onClick={() => appendFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#FDFBF5] dark:hover:bg-[#223250] disabled:opacity-45 rounded-lg transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add page (file)
                      </button>
                      <button
                        type="button"
                        disabled={!canAppendMore || preparing || scanning}
                        onClick={() => void handleOpenWebcam(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#FDFBF5] dark:hover:bg-[#223250] disabled:opacity-45 rounded-lg transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Add page (camera)
                      </button>
                    </div>

                    {pages.length > 1 && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={activePageIdx === 0}
                          onClick={() => handleMoveDraftPage(activePageIdx, -1)}
                          title="Move page earlier"
                          className="px-2 py-1 text-[11px] font-medium text-stone-600 dark:text-stone-300 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] disabled:opacity-35 rounded-lg"
                        >
                          ← Move
                        </button>
                        <button
                          type="button"
                          disabled={activePageIdx >= pages.length - 1}
                          onClick={() => handleMoveDraftPage(activePageIdx, 1)}
                          title="Move page later"
                          className="px-2 py-1 text-[11px] font-medium text-stone-600 dark:text-stone-300 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] disabled:opacity-35 rounded-lg"
                        >
                          Move →
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDraftPage(activePageIdx)}
                          title="Remove current page"
                          className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {preparing && (
                  <div className="flex items-center gap-2.5 text-xs text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl px-3.5 py-2.5">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 text-brand-700 dark:text-gold-400" />
                    <span>{preparingText}</span>
                  </div>
                )}

                {scanning && (
                  <div className="flex items-center gap-2.5 text-xs text-brand-900 dark:text-brand-200 bg-brand-50 dark:bg-brand-950/40 border border-brand-200 dark:border-brand-800 rounded-xl px-3.5 py-2.5">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>
                      {scanProgressText ||
                        'Reading dates, clinic, reference number, and prep instructions...'}
                    </span>
                  </div>
                )}

                {ocrNotice && !scanning && (
                  <div className="space-y-2 text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl px-3.5 py-2.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{ocrNotice}</span>
                    </div>
                    {pages.length > 0 && (
                      <div className="pl-6 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleRetryOcr}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg hover:bg-[#FDFBF5] transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          Retry offline
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTriggerAiFallback()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-brand-900 dark:text-brand-950 bg-gold-400 hover:bg-gold-300 rounded-lg transition-colors"
                        >
                          Scan with AI fallback
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!scanning && pages.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400">
                    <span>
                      {scanMethodLabel === 'ai'
                        ? 'Read via AI fallback'
                        : scanMethodLabel === 'offline-pdf'
                          ? 'Extracted from PDF text offline (0 quota)'
                          : 'Read offline in browser (0 AI quota)'}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleRetryOcr}
                        className="font-medium text-stone-700 dark:text-stone-300 hover:underline"
                      >
                        Re-read all
                      </button>
                      {scanMethodLabel !== 'ai' && (
                        <button
                          type="button"
                          onClick={() => void handleTriggerAiFallback()}
                          className="font-semibold text-brand-700 dark:text-gold-400 hover:underline"
                        >
                          Scan with AI fallback
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {confidenceNote && !scanning && (
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    Double-check: {confidenceNote}
                  </p>
                )}
              </div>

              {/* Right: Editable extracted fields */}
              <div className="lg:col-span-7 p-5 sm:p-6 space-y-4">
                {captureError && (
                  <div className="text-sm text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
                    {captureError}
                  </div>
                )}

                {!attachToEvent && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#ECE6D6] dark:border-[#223250]">
                    <span className="text-sm font-medium text-stone-900 dark:text-stone-100">
                      Save destination
                    </span>
                    <div className="inline-flex p-0.5 bg-[#F4EFE0] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-lg text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setAddToCalendar(true);
                          setScanIntent('appointment');
                          setLetterCategory('appointment');
                        }}
                        className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                          addToCalendar
                            ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-stone-100 shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        Calendar + copy
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddToCalendar(false);
                          setScanIntent('archive');
                          setLetterCategory((prev) => (prev === 'appointment' ? 'clinical' : prev));
                        }}
                        className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                          !addToCalendar
                            ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-stone-100 shadow-xs'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        Archive only
                      </button>
                    </div>
                  </div>
                )}

                {renderQuickMemberButtons(true)}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-7 space-y-1.5">
                    <label htmlFor="scan-title" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      {addToCalendar ? 'Appointment title' : 'Letter title'}
                    </label>
                    <input
                      id="scan-title"
                      type="text"
                      required
                      maxLength={LIMITS.EVENT_TITLE_MAX}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={
                        addToCalendar
                          ? 'Appointment title'
                          : 'Letter title'
                      }
                      className="w-full px-3.5 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="sm:col-span-5 space-y-1.5">
                    <label htmlFor="scan-category" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Letter type
                    </label>
                    <select
                      id="scan-category"
                      value={letterCategory}
                      onChange={(e) => setLetterCategory(e.target.value as LetterCategory)}
                      className="w-full min-w-0 max-w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      {(Object.keys(LETTER_CATEGORY_LABELS) as LetterCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {LETTER_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="scan-letter-date" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Date of letter
                    </label>
                    <input
                      id="scan-letter-date"
                      type="date"
                      value={letterDate}
                      onChange={(e) => setLetterDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      Printed date on the letter — used to order your archive
                    </p>
                  </div>

                  {(!attachToEvent && addToCalendar) || letterCategory === 'appointment' ? (
                    <div className="space-y-1.5">
                      <label htmlFor="scan-date" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        Appointment date {!attachToEvent && addToCalendar ? '*' : '(optional)'}
                      </label>
                      <input
                        id="scan-date"
                        type="date"
                        required={!attachToEvent && addToCalendar}
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label htmlFor="scan-patient" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        Patient
                      </label>
                      <input
                        id="scan-patient"
                        type="text"
                        maxLength={LIMITS.LETTER_PATIENT_MAX}
                        value={patientName}
                        onChange={(e) => {
                          memberSelectedManuallyRef.current = true;
                          setPatientName(e.target.value);
                        }}
                        placeholder="Patient name"
                        className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  )}
                </div>

                {!attachToEvent && addToCalendar && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <label htmlFor="scan-stime" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        Start time
                      </label>
                      <input
                        id="scan-stime"
                        type="time"
                        disabled={allDay}
                        value={startTime}
                        onChange={(e) => {
                          setStartTime(e.target.value);
                          if (e.target.value) setAllDay(false);
                        }}
                        className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 disabled:opacity-50"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="scan-etime" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        End time
                      </label>
                      <input
                        id="scan-etime"
                        type="time"
                        disabled={allDay}
                        value={endTime}
                        onChange={(e) => setEndTime(e.target.value)}
                        className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 disabled:opacity-50"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="scan-patient-cal" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        Patient on letter
                      </label>
                      <input
                        id="scan-patient-cal"
                        type="text"
                        maxLength={LIMITS.LETTER_PATIENT_MAX}
                        value={patientName}
                        onChange={(e) => {
                          memberSelectedManuallyRef.current = true;
                          setPatientName(e.target.value);
                        }}
                        placeholder="Patient name"
                        className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="scan-hosp" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Hospital / clinic
                    </label>
                    <input
                      id="scan-hosp"
                      type="text"
                      maxLength={LIMITS.LETTER_HOSPITAL_MAX}
                      value={hospital}
                      onChange={(e) => setHospital(e.target.value)}
                      placeholder="Hospital or clinic name"
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="scan-dept" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Department / ward
                    </label>
                    <input
                      id="scan-dept"
                      type="text"
                      maxLength={LIMITS.LETTER_DEPARTMENT_MAX}
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      placeholder="Department or ward"
                      className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="scan-ref" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Booking / reference number
                    </label>
                    <input
                      id="scan-ref"
                      type="text"
                      maxLength={LIMITS.LETTER_REFERENCE_MAX}
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="NHS, UBRN, or clinic reference"
                      className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="scan-phone" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                      Clinic telephone
                    </label>
                    <input
                      id="scan-phone"
                      type="text"
                      maxLength={LIMITS.LETTER_PHONE_MAX}
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="Clinic telephone number"
                      className="w-full px-3 py-2 text-sm tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>

                {!attachToEvent && addToCalendar && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="scan-loc" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                          Calendar location
                        </label>
                        <input
                          id="scan-loc"
                          type="text"
                          maxLength={LIMITS.EVENT_LOCATION_MAX}
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                          placeholder="Hospital, wing, floor or postcode"
                          className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="scan-clin" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                          Doctor / clinician
                        </label>
                        <input
                          id="scan-clin"
                          type="text"
                          maxLength={LIMITS.EVENT_CLINICIAN_MAX}
                          value={clinician}
                          onChange={(e) => setClinician(e.target.value)}
                          placeholder="Doctor or clinician name"
                          className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                        />
                      </div>
                    </div>

                    {/* Prep checklist */}
                    <div className="space-y-2">
                      <span className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                        Preparation checklist from letter
                      </span>
                      {checklist.length > 0 && (
                        <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-hidden">
                          {checklist.map((item) => (
                            <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs text-stone-800 dark:text-stone-200">
                              <span className="truncate">{item.text}</span>
                              <button
                                type="button"
                                onClick={() => setChecklist((prev) => prev.filter((x) => x.id !== item.id))}
                                aria-label={`Remove ${item.text}`}
                                className="p-1 text-stone-400 hover:text-rose-600"
                              >
                                <X className="w-3.5 h-3.5" />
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
                          placeholder="Add item to bring or prep instruction..."
                          className="flex-1 px-3 py-1.5 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                        />
                        <button
                          type="button"
                          onClick={handleAddCheckItem}
                          disabled={!newCheckItem.trim()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-lg hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-40"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="scan-summary" className="block text-xs font-medium text-stone-700 dark:text-stone-300">
                    Letter summary
                  </label>
                  <textarea
                    id="scan-summary"
                    rows={3}
                    maxLength={LIMITS.LETTER_SUMMARY_MAX}
                    value={extractedSummary}
                    onChange={(e) => setExtractedSummary(e.target.value)}
                    placeholder="Key instructions, fasting or parking notes, how to reschedule..."
                    className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 resize-y"
                  />
                </div>
              </div>
            </form>
          )}
          </ScannerErrorBoundary>
        </div>

        {/* Footer (Review stage) */}
        {stage === 'review' && (
          <div className="px-5 sm:px-6 py-3.5 border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between gap-3 shrink-0">
            <span className="text-xs text-stone-500 dark:text-stone-400 hidden sm:inline tabular-nums">
              {pages.length > 1
                ? `${pages.length} compressed pages (${totalSizeKB} KB total) sync privately with your household`
                : `Compressed copy (${totalSizeKB} KB) syncs privately with your household`}
            </span>
            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                className="px-4 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-white dark:hover:bg-[#1C2A45] rounded-xl transition-colors whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="letter-review-form"
                disabled={saving || scanning}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-55 rounded-xl transition-colors whitespace-nowrap"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    {attachToEvent
                      ? 'Attach letter copy'
                      : addToCalendar
                        ? 'Save letter & appointment'
                        : 'Save letter copy'}
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
