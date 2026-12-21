import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Loader2,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isSelectablePillRole } from '../data/categories';
import { captureNativePhotoFile, isNativePlatform, triggerHaptic } from '../lib/nativePlatform';
import {
  LIMITS,
  type AppointmentLetter,
  type AppointmentLetterPage,
  type FamilyEvent,
  type LetterCategory,
} from '../types';
import { formatFullDate } from '../utils/dateUtils';
import {
  ALLOWED_LETTER_MIME_TYPES,
  LETTER_CATEGORY_LABELS,
  MAX_LETTER_IMAGE_UPLOAD_BYTES,
  MAX_LETTER_UPLOAD_BYTES,
  buildSearchableLetterText,
  canvasToCompressedJpegWithOcrAsync,
  downloadJpegDataUrl,
  estimateDataUrlKB,
  extractPdfTextLayer,
  getRecommendedScanMaxDim,
  inferLetterCategory,
  isSafeJpegDataUrl,
  loadImageFileToCanvas,
  releaseCanvas,
  renderPdfPagesToJpegs,
  resolveLetterMimeType,
} from '../utils/letterUtils';

type ZoomStep = 0 | 1 | 2; // 0 = Fit, 1 = 150%, 2 = 225%
type RotationDeg = 0 | 90 | 180 | 270;

const ZOOM_LABELS: Record<ZoomStep, string> = {
  0: 'Fit',
  1: '150%',
  2: '225%',
};

const ROTATE_CLASS: Record<RotationDeg, string> = {
  0: 'rotate-0',
  90: 'rotate-90',
  180: 'rotate-180',
  270: '-rotate-90',
};

interface LetterDetailViewProps {
  letterId: string | null;
  initialLetter?: AppointmentLetter | null;
  backLabel?: string;
  onBack: () => void;
  onSelectLetter: (letter: AppointmentLetter) => void;
  onOpenEvent?: (event: FamilyEvent) => void;
}

export function LetterDetailView({
  letterId,
  initialLetter = null,
  backLabel = 'Hospital',
  onBack,
  onSelectLetter,
  onOpenEvent,
}: LetterDetailViewProps) {
  const {
    events,
    profiles,
    letters,
    lettersLoaded,
    quotaExceeded,
    usingCachedData,
    loadLetters,
    getLetterById,
    getLetterPages,
    appendLetterPages,
    removeLetterPage,
    updateLetter,
    deleteLetter,
    showToast,
  } = useFamily();

  const [letter, setLetter] = useState<AppointmentLetter | null>(initialLetter);
  const [extraPages, setExtraPages] = useState<AppointmentLetterPage[]>([]);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [appendingPages, setAppendingPages] = useState(false);
  const [appendStatusText, setAppendStatusText] = useState('');
  const [confirmRemovePageId, setConfirmRemovePageId] = useState<string | null>(null);
  const [removingPage, setRemovingPage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [zoomStep, setZoomStep] = useState<ZoomStep>(0);
  const [rotation, setRotation] = useState<RotationDeg>(0);
  const [copiedField, setCopiedField] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<LetterCategory>('other');
  const [editLetterDate, setEditLetterDate] = useState('');
  const [editAppointmentDate, setEditAppointmentDate] = useState('');
  const [editPatientName, setEditPatientName] = useState('');
  const [editHospital, setEditHospital] = useState('');
  const [editDepartment, setEditDepartment] = useState('');
  const [editReferenceNumber, setEditReferenceNumber] = useState('');
  const [editContactPhone, setEditContactPhone] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const copyTimerRef = useRef<number | null>(null);
  const appendFileInputRef = useRef<HTMLInputElement | null>(null);
  const appendCameraInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Load letter list in background so Prev / Next navigation works seamlessly
  useEffect(() => {
    if (!lettersLoaded) {
      void loadLetters().catch(() => {
        showToast('Could not load saved letters right now.', 'error');
      });
    }
  }, [lettersLoaded, loadLetters, showToast]);

  useEffect(() => {
    setZoomStep(0);
    setRotation(0);
    setActivePageIndex(0);
    setConfirmDelete(false);
    setConfirmRemovePageId(null);
    setCopiedField('');
    setEditing(false);
    setEditError('');

    if (!letterId) {
      setLetter(null);
      setExtraPages([]);
      return;
    }
    let cancelled = false;
    if (initialLetter && initialLetter.id === letterId && (isSafeJpegDataUrl(initialLetter.imageDataUrl) || quotaExceeded)) {
      setLetter(initialLetter);
    } else {
      const cached =
        (initialLetter && initialLetter.id === letterId ? initialLetter : null) ||
        letters.find((l) => l.id === letterId);
      if (cached && (isSafeJpegDataUrl(cached.imageDataUrl) || quotaExceeded)) {
        setLetter(cached);
      } else {
        if (cached) {
          setLetter(cached);
        }
        setLoading(!cached);
        void getLetterById(letterId)
          .then((found) => {
            if (!cancelled && found) setLetter(found);
          })
          .catch(() => {
            if (!cancelled && !cached) {
              setLetter(null);
              showToast('Could not load letter right now.', 'error');
            }
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      }
    }

    let pagesCancelled = false;
    setPagesLoading(true);
    void getLetterPages(letterId)
      .then((list) => {
        if (!pagesCancelled) setExtraPages(list);
      })
      .catch(() => {
        if (!pagesCancelled) setExtraPages([]);
      })
      .finally(() => {
        if (!pagesCancelled) setPagesLoading(false);
      });

    return () => {
      cancelled = true;
      pagesCancelled = true;
    };
  }, [letterId, initialLetter, letters, quotaExceeded, getLetterById, getLetterPages, showToast]);

  const { currentIndex, prevLetter, nextLetter } = useMemo(() => {
    if (!letterId || letters.length < 2) {
      return { currentIndex: -1, prevLetter: null, nextLetter: null };
    }
    const idx = letters.findIndex((l) => l.id === letterId);
    if (idx === -1) return { currentIndex: -1, prevLetter: null, nextLetter: null };
    return {
      currentIndex: idx,
      prevLetter: idx > 0 ? letters[idx - 1] : null,
      nextLetter: idx < letters.length - 1 ? letters[idx + 1] : null,
    };
  }, [letterId, letters]);

  const allPages = useMemo(() => {
    if (!letter) return [];
    const list: Array<{ pageNumber: number; pageId?: string; imageDataUrl: string }> = [];
    if (isSafeJpegDataUrl(letter.imageDataUrl)) {
      list.push({ pageNumber: 1, imageDataUrl: letter.imageDataUrl });
    }
    for (const pg of extraPages) {
      if (isSafeJpegDataUrl(pg.imageDataUrl)) {
        list.push({ pageNumber: pg.pageNumber, pageId: pg.id, imageDataUrl: pg.imageDataUrl });
      }
    }
    return list;
  }, [letter, extraPages]);

  const safePageIndex = allPages.length > 0 ? Math.min(activePageIndex, allPages.length - 1) : 0;
  const activePage = allPages[safePageIndex] || null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        onBack();
      } else if (e.key === 'ArrowLeft' && prevLetter) {
        onSelectLetter(prevLetter);
      } else if (e.key === 'ArrowRight' && nextLetter) {
        onSelectLetter(nextLetter);
      } else if (e.key === 'r' || e.key === 'R') {
        setRotation((deg) => ((deg + 90) % 360) as RotationDeg);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, prevLetter, nextLetter, onSelectLetter]);

  const linkedEvent = letter?.eventId
    ? events.find((e) => e.id === letter.eventId) || null
    : letterId
      ? events.find((e) => e.letterId === letterId) || null
      : null;

  const hasValidImage = allPages.length > 0;
  const isSideways = rotation === 90 || rotation === 270;

  const cycleZoom = () => setZoomStep((z) => ((z + 1) % 3) as ZoomStep);
  const zoomIn = () => setZoomStep((z) => (z < 2 ? ((z + 1) as ZoomStep) : 2));
  const zoomOut = () => setZoomStep((z) => (z > 0 ? ((z - 1) as ZoomStep) : 0));
  const rotateLeft = () => setRotation((deg) => ((deg + 270) % 360) as RotationDeg);
  const rotateRight = () => setRotation((deg) => ((deg + 90) % 360) as RotationDeg);

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      showToast(`${label} copied`, 'success');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedField('');
      }, 1800);
    } catch {
      showToast('Could not copy to clipboard.', 'error');
    }
  };

  const startEditing = () => {
    if (!letter) return;
    setEditTitle(letter.title);
    setEditCategory(inferLetterCategory(letter));
    setEditLetterDate(letter.letterDate || '');
    setEditAppointmentDate(letter.appointmentDate || '');
    setEditPatientName(letter.patientName || '');
    setEditHospital(letter.hospital || '');
    setEditDepartment(letter.department || '');
    setEditReferenceNumber(letter.referenceNumber || '');
    setEditContactPhone(letter.contactPhone || '');
    setEditSummary(letter.extractedSummary || '');
    setEditError('');
    setEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!letter) return;
    if (!editTitle.trim()) {
      setEditError('Please enter a letter title.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      const updated = await updateLetter(letter.id, {
        title: editTitle,
        letterCategory: editCategory,
        letterDate: editLetterDate,
        appointmentDate: editAppointmentDate,
        patientName: editPatientName,
        hospital: editHospital,
        department: editDepartment,
        referenceNumber: editReferenceNumber,
        contactPhone: editContactPhone,
        extractedSummary: editSummary,
      });
      if (updated) {
        setLetter(updated);
        onSelectLetter(updated);
      }
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not update letter details.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!letter) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await deleteLetter(letter.id, linkedEvent?.id);
      onBack();
    } finally {
      setDeleting(false);
    }
  };

  const handleAppendFiles = async (fileList: FileList | File[]) => {
    if (!letter) return;
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const remainingSlots = LIMITS.LETTER_STORED_PAGES_MAX - allPages.length;
    if (remainingSlots <= 0) {
      showToast(`Maximum ${LIMITS.LETTER_STORED_PAGES_MAX} pages per letter reached.`, 'error');
      return;
    }

    for (const file of files) {
      const mime = resolveLetterMimeType(file);
      if (mime === 'image/heic') {
        showToast('HEIC photos are not supported directly. Please use JPG, PNG, WebP, or camera.', 'error');
        return;
      }
      if (!ALLOWED_LETTER_MIME_TYPES.has(mime)) {
        showToast('Please select JPG, PNG, WebP photos or a PDF.', 'error');
        return;
      }
      if (file.size === 0) {
        showToast('Selected file appears empty.', 'error');
        return;
      }
      const maxBytes = mime === 'application/pdf' ? MAX_LETTER_UPLOAD_BYTES : MAX_LETTER_IMAGE_UPLOAD_BYTES;
      if (file.size > maxBytes) {
        showToast(
          mime === 'application/pdf'
            ? 'PDF is larger than 8 MB.'
            : 'Photo is larger than 20 MB.',
          'error'
        );
        return;
      }
    }

    setAppendingPages(true);
    setAppendStatusText('Compressing new page...');
    try {
      const newDataUrls: string[] = [];
      const extractedTextBlocks: string[] = [];
      let nextPageNumber = allPages.length + 1;

      for (const file of files) {
        const slotsLeft = remainingSlots - newDataUrls.length;
        if (slotsLeft <= 0) break;
        const mime = resolveLetterMimeType(file);
        if (mime === 'application/pdf') {
          const rendered = await renderPdfPagesToJpegs(file, slotsLeft, (p, total) => {
            setAppendStatusText(`Rendering PDF page ${p} of ${total}...`);
          });
          newDataUrls.push(...rendered.pageDataUrls);
          try {
            const pdfText = await extractPdfTextLayer(file, slotsLeft);
            if (pdfText.hasDigitalText && pdfText.text) {
              extractedTextBlocks.push(pdfText.text);
            }
          } catch {
            // Fall through to OCR below if needed
          }
          nextPageNumber += rendered.pageDataUrls.length;
        } else {
          setAppendStatusText('Compressing page...');
          const canvas = await loadImageFileToCanvas(file, getRecommendedScanMaxDim());
          try {
            const { imageDataUrl } = await canvasToCompressedJpegWithOcrAsync(canvas);
            newDataUrls.push(imageDataUrl);
            nextPageNumber += 1;
          } finally {
            releaseCanvas(canvas);
          }
        }
      }

      if (newDataUrls.length === 0) return;

      let combinedAdditionalText = extractedTextBlocks.join('\n\n');
      if (!combinedAdditionalText) {
        setAppendStatusText('Indexing added page text for search...');
        try {
          const { extractTextFromLetterPagesOffline } = await import('../utils/offlineOcr');
          combinedAdditionalText = await extractTextFromLetterPagesOffline(
            newDataUrls.map((dataUrl) => ({ dataUrl })),
            allPages.length + 1
          );
        } catch {
          combinedAdditionalText = buildSearchableLetterText([], allPages.length + 1);
        }
      }

      const startNewIdx = allPages.length;
      const result = await appendLetterPages(letter.id, newDataUrls, combinedAdditionalText);
      if (result) {
        setLetter(result.letter);
        setExtraPages(result.pages);
        setActivePageIndex(startNewIdx);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add extra pages.', 'error');
    } finally {
      setAppendingPages(false);
      setAppendStatusText('');
    }
  };

  const handleAppendFromCamera = async () => {
    if (isNativePlatform()) {
      try {
        const file = await captureNativePhotoFile('hospital-letter-page');
        if (file) {
          void triggerHaptic('light');
          await handleAppendFiles([file]);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not open camera.', 'error');
      }
      return;
    }
    appendCameraInputRef.current?.click();
  };

  const handleRemoveExtraPage = async (pageId: string) => {
    if (!letter) return;
    if (confirmRemovePageId !== pageId) {
      setConfirmRemovePageId(pageId);
      return;
    }
    setRemovingPage(true);
    try {
      const res = await removeLetterPage(letter.id, pageId);
      if (res) {
        setLetter(res.letter);
        setExtraPages(res.pages);
        setActivePageIndex((prev) => Math.max(0, Math.min(prev, res.pages.length)));
      }
      setConfirmRemovePageId(null);
    } finally {
      setRemovingPage(false);
    }
  };

  const telHref = letter?.contactPhone
    ? `tel:${letter.contactPhone.replace(/[^+\d]/g, '')}`
    : '';

  const widthClass =
    zoomStep === 0 ? 'w-full' : zoomStep === 1 ? 'w-[150%] max-w-none' : 'w-[225%] max-w-none';

  return (
    <div className="space-y-4">
      {/* Top dedicated screen header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E6DFCC] dark:border-[#223250] no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-sm font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>

          <div className="min-w-0">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-stone-900 dark:text-stone-50 truncate">
              {letter?.title || 'Appointment letter'}
            </h1>
            {currentIndex !== -1 && letters.length > 1 && (
              <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                Letter {currentIndex + 1} of {letters.length}
              </p>
            )}
          </div>
        </div>

        {/* Prev / Next + Export controls */}
        <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto shrink-0">
          {letters.length > 1 && currentIndex !== -1 && (
            <div className="inline-flex items-center bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl p-0.5 mr-1">
              <button
                type="button"
                disabled={!prevLetter}
                onClick={() => prevLetter && onSelectLetter(prevLetter)}
                title="Previous letter"
                aria-label="Previous letter"
                className="p-2 text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-35 rounded-lg transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!nextLetter}
                onClick={() => nextLetter && onSelectLetter(nextLetter)}
                title="Next letter"
                aria-label="Next letter"
                className="p-2 text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-35 rounded-lg transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {activePage && letter && (
            <>
              <button
                type="button"
                onClick={() =>
                  downloadJpegDataUrl(
                    activePage.imageDataUrl,
                    allPages.length > 1
                      ? `${letter.title || letter.fileName}-page-${activePage.pageNumber}`
                      : letter.title || letter.fileName
                  )
                }
                title={allPages.length > 1 ? `Download page ${activePage.pageNumber} JPEG` : 'Download JPEG copy'}
                aria-label="Download JPEG copy"
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">
                  {allPages.length > 1 ? `Page ${activePage.pageNumber}` : 'Download'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                title={allPages.length > 1 ? `Print all ${allPages.length} pages` : 'Print letter'}
                aria-label="Print letter"
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                <Printer className="w-4 h-4" />
                <span className="hidden sm:inline">
                  {allPages.length > 1 ? `Print (${allPages.length})` : 'Print'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main content */}
      {loading ? (
        <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl py-28 flex flex-col items-center gap-3 text-stone-500 dark:text-stone-400">
          <Loader2 className="w-6 h-6 animate-spin text-brand-700 dark:text-gold-400" />
          <span className="text-sm">Loading scanned copy...</span>
        </div>
      ) : !letter ? (
        <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl py-24 px-6 text-center space-y-3">
          <FileText className="w-8 h-8 text-stone-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
              Letter copy not found
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              It may have been deleted by another member of your household.
            </p>
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 rounded-xl transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to {backLabel}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Full-bleed Photo Canvas with Page switcher, Zoom & Rotate toolbar */}
          <section className="lg:col-span-8 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            <input
              ref={appendFileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleAppendFiles(e.target.files);
                }
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={appendCameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleAppendFiles(e.target.files);
                }
                e.target.value = '';
              }}
              className="hidden"
            />

            {hasValidImage && (
              <div className="px-4 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={zoomOut}
                    disabled={zoomStep === 0}
                    title="Zoom out"
                    aria-label="Zoom out"
                    className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-700 dark:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] disabled:opacity-35 rounded-lg transition-colors"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={cycleZoom}
                    className="px-2.5 py-1.5 min-h-[36px] text-xs font-semibold tabular-nums text-stone-800 dark:text-stone-100 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-lg transition-colors"
                    title="Tap to cycle zoom"
                  >
                    {ZOOM_LABELS[zoomStep]}
                  </button>
                  <button
                    type="button"
                    onClick={zoomIn}
                    disabled={zoomStep === 2}
                    title="Zoom in"
                    aria-label="Zoom in"
                    className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-stone-700 dark:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] disabled:opacity-35 rounded-lg transition-colors"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>

                {allPages.length > 1 && (
                  <div className="inline-flex items-center gap-1 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg p-0.5">
                    <button
                      type="button"
                      disabled={safePageIndex <= 0}
                      onClick={() => {
                        setConfirmRemovePageId(null);
                        setActivePageIndex((i) => Math.max(0, i - 1));
                      }}
                      title="Previous page"
                      aria-label="Previous page"
                      className="p-1.5 text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-35 rounded-md transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2 text-xs font-semibold text-stone-800 dark:text-stone-100 tabular-nums whitespace-nowrap">
                      Page {safePageIndex + 1} of {allPages.length}
                    </span>
                    <button
                      type="button"
                      disabled={safePageIndex >= allPages.length - 1}
                      onClick={() => {
                        setConfirmRemovePageId(null);
                        setActivePageIndex((i) => Math.min(allPages.length - 1, i + 1));
                      }}
                      title="Next page"
                      aria-label="Next page"
                      className="p-1.5 text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-35 rounded-md transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={rotateLeft}
                    title="Rotate 90° left"
                    aria-label="Rotate 90 degrees left"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-lg transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Left</span>
                  </button>
                  <button
                    type="button"
                    onClick={rotateRight}
                    title="Rotate 90° right (R)"
                    aria-label="Rotate 90 degrees right"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-lg transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Right</span>
                  </button>
                  {(zoomStep !== 0 || rotation !== 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setZoomStep(0);
                        setRotation(0);
                      }}
                      className="px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-brand-700 dark:text-gold-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-lg transition-colors"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="bg-[#ECE6D6] dark:bg-[#110F0D] p-3 sm:p-5 space-y-3">
              <div className="max-h-[76dvh] overflow-auto rounded-xl border border-[#DAD1BA] dark:border-[#283A5C] bg-white printable-letter">
                {activePage ? (
                  <>
                    <div className="print:hidden">
                      {isSideways ? (
                        <div
                          className={`${widthClass} aspect-square flex items-center justify-center p-4 overflow-hidden bg-white`}
                        >
                          <img
                            src={activePage.imageDataUrl}
                            alt={`${letter.title} — page ${activePage.pageNumber}`}
                            onClick={cycleZoom}
                            className={`max-w-full max-h-full object-contain transition-transform duration-200 ${ROTATE_CLASS[rotation]} ${
                              zoomStep === 2 ? 'cursor-zoom-out' : 'cursor-zoom-in'
                            }`}
                          />
                        </div>
                      ) : (
                        <img
                          src={activePage.imageDataUrl}
                          alt={`${letter.title} — page ${activePage.pageNumber}`}
                          onClick={cycleZoom}
                          className={`${widthClass} h-auto block transition-transform duration-200 ${ROTATE_CLASS[rotation]} ${
                            zoomStep === 2 ? 'cursor-zoom-out' : 'cursor-zoom-in'
                          }`}
                        />
                      )}
                    </div>
                    {/* Full multi-page stack used only when printing */}
                    <div className="hidden print:block space-y-4">
                      {allPages.map((pg) => (
                        <div key={`print-${pg.pageNumber}`} className="break-after-page last:break-after-auto">
                          <img
                            src={pg.imageDataUrl}
                            alt={`${letter.title} — page ${pg.pageNumber}`}
                            className="w-full h-auto block"
                          />
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="p-10 sm:p-16 text-center space-y-1.5">
                    <p className="text-xs font-medium text-stone-700 dark:text-stone-300">
                      {quotaExceeded || usingCachedData
                        ? 'Scan image unavailable in cached mode'
                        : 'Preview image unavailable.'}
                    </p>
                    {(quotaExceeded || usingCachedData) && (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 max-w-md mx-auto">
                        Letter details, dates, hospital info, reference numbers, and notes remain cached. Scan images reload once cloud sync resumes.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Thumbnail page strip & Add/Remove extra pages */}
              <div className="space-y-2.5 no-print">
                {(allPages.length > 1 || pagesLoading) && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {allPages.map((pg, idx) => {
                      const isSelected = idx === safePageIndex;
                      return (
                        <button
                          key={pg.pageId || `page-${pg.pageNumber}`}
                          type="button"
                          onClick={() => {
                            setConfirmRemovePageId(null);
                            setActivePageIndex(idx);
                          }}
                          className={`relative w-12 h-16 shrink-0 rounded-lg overflow-hidden border-2 bg-white transition-colors ${
                            isSelected
                              ? 'border-brand-700 dark:border-gold-400 ring-2 ring-brand-700/20 dark:ring-gold-400/25'
                              : 'border-[#DAD1BA] dark:border-[#33486E] opacity-80 hover:opacity-100'
                          }`}
                          title={`Page ${pg.pageNumber}`}
                        >
                          <img
                            src={pg.imageDataUrl}
                            alt={`Page ${pg.pageNumber}`}
                            className="w-full h-full object-cover object-top"
                          />
                          <span className="absolute bottom-0 inset-x-0 bg-stone-950/70 text-[10px] font-semibold text-white text-center leading-tight py-0.5 tabular-nums">
                            {pg.pageNumber}
                          </span>
                        </button>
                      );
                    })}
                    {pagesLoading && (
                      <div className="w-12 h-16 shrink-0 rounded-lg border border-[#DAD1BA] dark:border-[#33486E] bg-white/70 dark:bg-[#152036] flex items-center justify-center">
                        <Loader2 className="w-4 h-4 animate-spin text-stone-500" />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {allPages.length < LIMITS.LETTER_STORED_PAGES_MAX ? (
                      <>
                        <button
                          type="button"
                          disabled={appendingPages}
                          onClick={() => appendFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#FDFBF5] dark:hover:bg-[#223250] disabled:opacity-50 rounded-lg transition-colors"
                        >
                          {appendingPages ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          {appendingPages ? appendStatusText || 'Adding...' : 'Add page (file / PDF)'}
                        </button>
                        <button
                          type="button"
                          disabled={appendingPages}
                          onClick={() => void handleAppendFromCamera()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium text-stone-800 dark:text-stone-100 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#FDFBF5] dark:hover:bg-[#223250] disabled:opacity-50 rounded-lg transition-colors"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          Add page (camera)
                        </button>
                      </>
                    ) : (
                      <span className="text-[11px] text-stone-500 dark:text-stone-400">
                        Maximum {LIMITS.LETTER_STORED_PAGES_MAX} stored pages reached
                      </span>
                    )}
                  </div>

                  {activePage?.pageId && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={removingPage}
                        onClick={() => void handleRemoveExtraPage(activePage.pageId!)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-lg transition-colors ${
                          confirmRemovePageId === activePage.pageId
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'text-rose-700 dark:text-rose-400 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-rose-50 dark:hover:bg-rose-950/40'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {confirmRemovePageId === activePage.pageId
                          ? `Confirm remove page ${activePage.pageNumber}`
                          : `Remove page ${activePage.pageNumber}`}
                      </button>
                      {confirmRemovePageId === activePage.pageId && (
                        <button
                          type="button"
                          onClick={() => setConfirmRemovePageId(null)}
                          className="px-2 py-1 text-xs text-stone-600 dark:text-stone-300 hover:underline"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400 tabular-nums no-print">
                <span className="truncate">
                  {letter.fileName}
                  {activePage ? ` · ${estimateDataUrlKB(activePage.imageDataUrl)} KB` : ''}
                  {allPages.length > 1
                    ? ` · Page ${safePageIndex + 1} of ${allPages.length} stored`
                    : letter.pageCount > 1
                      ? ` · Page 1 (${letter.pageCount} pages in original document)`
                      : ''}
                </span>
                {hasValidImage && (
                  <span>
                    Tap photo to zoom{rotation !== 0 ? ` · Rotated ${rotation}°` : ''}
                  </span>
                )}
              </div>
            </div>
          </section>

          {/* Right: Structured Letter Details */}
          <aside className="lg:col-span-4 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-5 sm:p-6 space-y-5 lg:sticky lg:top-20 no-print">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-stone-900 dark:text-stone-100">
                Letter details
              </h2>
              {!editing ? (
                <button
                  type="button"
                  onClick={startEditing}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-lg transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                  Edit details
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                  Cancel
                </button>
              )}
            </div>

            {editing ? (
              <form onSubmit={handleSaveEdit} className="space-y-3 text-sm">
                {editError && (
                  <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg px-3 py-2">
                    {editError}
                  </p>
                )}

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-title" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Title
                  </label>
                  <input
                    id="edit-ltr-title"
                    type="text"
                    required
                    maxLength={LIMITS.LETTER_TITLE_MAX}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-category" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Letter type
                  </label>
                  <select
                    id="edit-ltr-category"
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as LetterCategory)}
                    className="w-full min-w-0 max-w-full px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                  >
                    {(Object.keys(LETTER_CATEGORY_LABELS) as LetterCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {LETTER_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="edit-ltr-date" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                      Date of letter
                    </label>
                    <input
                      id="edit-ltr-date"
                      type="date"
                      value={editLetterDate}
                      onChange={(e) => setEditLetterDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edit-ltr-appt" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                      Appointment date
                    </label>
                    <input
                      id="edit-ltr-appt"
                      type="date"
                      value={editAppointmentDate}
                      onChange={(e) => setEditAppointmentDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-patient" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Patient
                  </label>
                  <input
                    id="edit-ltr-patient"
                    type="text"
                    maxLength={LIMITS.LETTER_PATIENT_MAX}
                    value={editPatientName}
                    onChange={(e) => setEditPatientName(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                  />
                  {profiles.some((p) => isSelectablePillRole(p.role)) && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {profiles
                        .filter((p) => isSelectablePillRole(p.role))
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setEditPatientName(p.name)}
                            className={`px-2 py-0.5 text-[11px] rounded-md border transition-colors ${
                              editPatientName.toLowerCase().includes(p.name.trim().toLowerCase())
                                ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-600 text-brand-900 dark:text-brand-200'
                                : 'bg-[#FDFBF5] dark:bg-[#111A2B] border-[#DAD1BA] dark:border-[#33486E] text-stone-600 dark:text-stone-300'
                            }`}
                          >
                            {p.name}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-hosp" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Hospital / clinic
                  </label>
                  <input
                    id="edit-ltr-hosp"
                    type="text"
                    maxLength={LIMITS.LETTER_HOSPITAL_MAX}
                    value={editHospital}
                    onChange={(e) => setEditHospital(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-dept" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Department
                  </label>
                  <input
                    id="edit-ltr-dept"
                    type="text"
                    maxLength={LIMITS.LETTER_DEPARTMENT_MAX}
                    value={editDepartment}
                    onChange={(e) => setEditDepartment(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="edit-ltr-ref" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                      Reference
                    </label>
                    <input
                      id="edit-ltr-ref"
                      type="text"
                      maxLength={LIMITS.LETTER_REFERENCE_MAX}
                      value={editReferenceNumber}
                      onChange={(e) => setEditReferenceNumber(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edit-ltr-phone" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                      Clinic phone
                    </label>
                    <input
                      id="edit-ltr-phone"
                      type="text"
                      maxLength={LIMITS.LETTER_PHONE_MAX}
                      value={editContactPhone}
                      onChange={(e) => setEditContactPhone(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs tabular-nums bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="edit-ltr-summary" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                    Summary
                  </label>
                  <textarea
                    id="edit-ltr-summary"
                    rows={3}
                    maxLength={LIMITS.LETTER_SUMMARY_MAX}
                    value={editSummary}
                    onChange={(e) => setEditSummary(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100 resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-lg hover:bg-[#F4EFE0] dark:hover:bg-[#223250]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 disabled:opacity-55 rounded-lg transition-colors"
                  >
                    {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    Save changes
                  </button>
                </div>
              </form>
            ) : (
              <>
                <dl className="space-y-3 text-sm">
                  <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                    <dt className="text-stone-500 dark:text-stone-400">Type</dt>
                    <dd className="font-medium text-stone-900 dark:text-stone-100 text-right">
                      {LETTER_CATEGORY_LABELS[inferLetterCategory(letter)]}
                    </dd>
                  </div>
                  {letter.letterDate && (
                    <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Date of letter</dt>
                      <dd className="font-medium text-stone-900 dark:text-stone-100 tabular-nums text-right">
                        {formatFullDate(letter.letterDate)}
                      </dd>
                    </div>
                  )}
                  {letter.appointmentDate && (
                    <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Appointment date</dt>
                      <dd className="font-medium text-stone-900 dark:text-stone-100 tabular-nums text-right">
                        {formatFullDate(letter.appointmentDate)}
                      </dd>
                    </div>
                  )}
                  {letter.patientName && (
                    <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Patient</dt>
                      <dd className="font-medium text-stone-900 dark:text-stone-100 text-right">
                        {letter.patientName}
                      </dd>
                    </div>
                  )}
                  {letter.hospital && (
                    <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Hospital / clinic</dt>
                      <dd className="font-medium text-stone-900 dark:text-stone-100 text-right">
                        {letter.hospital}
                      </dd>
                    </div>
                  )}
                  {letter.department && (
                    <div className="flex justify-between gap-4 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Department</dt>
                      <dd className="text-stone-800 dark:text-stone-200 text-right">
                        {letter.department}
                      </dd>
                    </div>
                  )}
                  {letter.referenceNumber && (
                    <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Reference</dt>
                      <dd className="flex items-center gap-1.5 font-mono text-xs text-stone-900 dark:text-stone-100 tabular-nums">
                        <span>{letter.referenceNumber}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopy('Reference number', letter.referenceNumber)}
                          aria-label="Copy reference number"
                          className="p-1.5 text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 rounded-lg"
                        >
                          {copiedField === 'Reference number' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </dd>
                    </div>
                  )}
                  {letter.contactPhone && (
                    <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <dt className="text-stone-500 dark:text-stone-400">Clinic phone</dt>
                      <dd className="flex items-center gap-1.5 text-xs font-medium text-stone-900 dark:text-stone-100 tabular-nums">
                        {telHref ? (
                          <a
                            href={telHref}
                            className="inline-flex items-center gap-1 text-brand-700 dark:text-gold-400 hover:underline"
                          >
                            <Phone className="w-3 h-3" />
                            {letter.contactPhone}
                          </a>
                        ) : (
                          <span>{letter.contactPhone}</span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopy('Phone number', letter.contactPhone)}
                          aria-label="Copy phone number"
                          className="p-1.5 text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 rounded-lg"
                        >
                          {copiedField === 'Phone number' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </dd>
                    </div>
                  )}
                </dl>

                {letter.extractedSummary && (
                  <div className="space-y-1.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
                      Summary
                    </h3>
                    <p className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed whitespace-pre-wrap">
                      {letter.extractedSummary}
                    </p>
                  </div>
                )}

                {linkedEvent && onOpenEvent && (
                  <button
                    type="button"
                    onClick={() => onOpenEvent(linkedEvent)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-sm font-medium text-brand-900 dark:text-gold-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100/70 dark:hover:bg-brand-950/75 rounded-xl transition-colors"
                  >
                    <Calendar className="w-4 h-4" />
                    Open linked calendar appointment
                  </button>
                )}

                <div className="pt-3 border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={deleting}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl transition-colors ${
                      confirmDelete
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {deleting
                      ? 'Deleting...'
                      : confirmDelete
                        ? 'Confirm delete copy'
                        : 'Delete letter copy'}
                  </button>

                  {confirmDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-2 text-xs font-medium text-stone-600 dark:text-stone-300 hover:underline"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
