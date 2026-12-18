import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BellPlus,
  CalendarOff,
  Check,
  ChefHat,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Eye,
  ImagePlus,
  Link2,
  Link2Off,
  Loader2,
  MessageSquareText,
  Plus,
  Printer,
  RefreshCw,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { useBackNavigation } from '../hooks/useBackNavigation';
import { formatFirestoreUserError } from '../lib/firebase';
import { isSelectablePillRole } from '../data/categories';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import {
  LIMITS,
  PATTERNS,
  type FamilyEvent,
  type FamilyProfile,
  type SchoolTimetable,
  type TimetableDayNumber,
  type TimetableLesson,
  type TimetableLessonKind,
  type TimetableRotation,
  type TimetableWeekCode,
  type TimetableWeekStyle,
} from '../types';
import { addDaysISO, diffDaysISO, formatShortDate, makeSafeId } from '../utils/dateUtils';
import {
  findSchoolDayOffReason,
  getUpcomingLessonDates,
  resolveNextTermTimeSchoolDate,
} from '../utils/schoolCalendarUtils';
import {
  buildTimetableShareUrl,
  detectPracticalKitCue,
  formatDayName,
  formatIngredientsText,
  formatLessonTimeRange,
  formatRoomLabel,
  formatTimetableAsText,
  formatWeekdayWithDate,
  formatWeekLabel,
  getAllLessonIngredientDates,
  getLessonIngredientsForDate,
  getMondayOfWeekISO,
  getNextWeekdayISO,
  getTimetableCoverage,
  getWeekDateRangeLabel,
  getWeekDatesISO,
  getWeekdayNumber,
  isCateringSubject,
  LESSON_KIND_LABELS,
  parseIngredientsForImport,
  parseIngredientsLines,
  resolveActiveTimetableWeek,
  sanitizeIngredientDates,
  sanitizeIngredientsByDate,
  sanitizeTimetableLesson,
  sortTimetableLessons,
  isUsingFallbackShareOrigin,
  TIMETABLE_DAYS,
} from '../utils/timetableUtils';
import { exportTimetableAsImage } from '../utils/timetableExport';
import { ErrorBoundary } from './ErrorBoundary';
import { MemberAvatar } from './MemberAvatar';
import { SharedTimetableView } from './SharedTimetableView';
import { Suspense, lazy } from 'react';
const TimetableImportModal = lazy(() => import('./TimetableImportModal').then(m => ({ default: m.TimetableImportModal })));

interface SchoolTimetableSectionProps {
  events: FamilyEvent[];
  focusRequest?: {
    dateISO?: string;
    childId?: string;
    lessonId?: string;
    nonce: number;
  } | null;
}

interface LessonEditorState {
  open: boolean;
  timetableId: string;
  isNew: boolean;
  draft: TimetableLesson;
}

function ChildAvatar({
  profile,
  size = 'sm',
}: {
  profile: FamilyProfile | undefined;
  size?: 'xs' | 'sm' | 'md';
}) {
  return (
    <MemberAvatar
      profile={profile}
      name={profile?.name ?? 'Child'}
      size={size === 'md' ? 'lg' : size}
      ariaHidden
    />
  );
}

export function SchoolTimetableSection({ events, focusRequest }: SchoolTimetableSectionProps) {
  const {
    profiles,
    timetables,
    reminders,
    publicBankHolidays,
    updateTimetable,
    calibrateTimetable,
    deleteTimetable,
    enableTimetableShare,
    rotateTimetableShare,
    updateTimetableShareOptions,
    revokeTimetableShare,
    addReminder,
    updateReminder,
    sendIngredientsToFamilyList,
    showToast,
  } = useFamily();

  const todayISO = useLiveTodayISO();
  const prevTodayRef = useRef(todayISO);
  const todayWeekday = getWeekdayNumber(todayISO);
  const defaultDay: TimetableDayNumber = todayWeekday ?? 1;

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const childProfiles = useMemo(
    () => profiles.filter((p) => p.role === 'child').sort((a, b) => a.name.localeCompare(b.name)),
    [profiles]
  );
  const allChildIds = useMemo(() => childProfiles.map((p) => p.id), [childProfiles]);

  // Sort saved timetables alphabetically by child name so switcher order stays calm & predictable
  const sortedTimetables = useMemo(() => {
    return [...timetables].sort((a, b) => {
      const nameA = profileMap.get(a.childId)?.name ?? a.label ?? '';
      const nameB = profileMap.get(b.childId)?.name ?? b.label ?? '';
      return nameA.localeCompare(nameB);
    });
  }, [timetables, profileMap]);

  const childrenWithoutTimetable = useMemo(() => {
    const withSet = new Set(timetables.map((t) => t.childId));
    return childProfiles.filter((c) => !withSet.has(c.id));
  }, [childProfiles, timetables]);

  // Active view: a child's timetable `childId`, or `'__all__'` for side-by-side day comparison
  const [selectedKey, setSelectedKey] = useState<string>(() =>
    sortedTimetables.length >= 2 ? '__all__' : (sortedTimetables[0]?.childId ?? '')
  );
  const initialDefaultAppliedRef = useRef(false);
  const [selectedDay, setSelectedDay] = useState<TimetableDayNumber>(defaultDay);
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [showBreaksAndReg, setShowBreaksAndReg] = useState(false);
  const [mobileLayout, setMobileLayout] = useState<'day' | 'week'>('day');
  const [highlightedLessonId, setHighlightedLessonId] = useState<string | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const skipNextWeekResetRef = useRef(false);

  const clearHighlight = useCallback(() => {
    if (highlightTimeoutRef.current !== null) {
      window.clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = null;
    }
    setHighlightedLessonId(null);
  }, []);

  useEffect(() => {
    const handleInteraction = () => {
      clearHighlight();
    };
    window.addEventListener('pointerdown', handleInteraction, { passive: true });
    window.addEventListener('keydown', handleInteraction, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, [clearHighlight]);

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return;

    if (focusRequest.childId && timetables.some((t) => t.childId === focusRequest.childId)) {
      initialDefaultAppliedRef.current = true;
      if (selectedKey !== focusRequest.childId) {
        skipNextWeekResetRef.current = true;
        setSelectedKey(focusRequest.childId);
      }
    }

    if (focusRequest.dateISO) {
      const weekday = getWeekdayNumber(focusRequest.dateISO);
      if (weekday && weekday >= 1 && weekday <= 5) {
        setSelectedDay(weekday as TimetableDayNumber);
      }
      try {
        const targetMon = getMondayOfWeekISO(focusRequest.dateISO);
        const currMon = getMondayOfWeekISO(todayISO);
        const offsetWeeks = Math.round(diffDaysISO(targetMon, currMon) / 7);
        if (Number.isFinite(offsetWeeks)) {
          setWeekOffset(offsetWeeks);
        }
      } catch {
        // Safe fallback
      }
    }

    if (focusRequest.lessonId) {
      const targetLessonId = focusRequest.lessonId;
      setHighlightedLessonId(targetLessonId);
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
      highlightTimeoutRef.current = window.setTimeout(() => {
        setHighlightedLessonId(null);
        highlightTimeoutRef.current = null;
      }, 4500);

      window.setTimeout(() => {
        const candidates = Array.from(document.querySelectorAll('[data-lesson-id]'));
        const visibleMatch =
          candidates.find(
            (el) =>
              el.getAttribute('data-lesson-id') === targetLessonId &&
              (el as HTMLElement).getBoundingClientRect().height > 0
          ) ??
          candidates.find((el) => el.getAttribute('data-lesson-id') === targetLessonId);
        if (visibleMatch) {
          visibleMatch.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 80);
    }
  }, [focusRequest, todayISO, timetables]);

  useEffect(() => {
    if (prevTodayRef.current === todayISO) return;
    const prevWeekday = getWeekdayNumber(prevTodayRef.current) ?? 1;
    prevTodayRef.current = todayISO;
    setSelectedDay((curr) => (curr === prevWeekday ? getWeekdayNumber(todayISO) ?? 1 : curr));
  }, [todayISO]);

  // Settings drawer state for active child timetable
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [flippingWeek, setFlippingWeek] = useState(false);

  const [editChildId, setEditChildId] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editSchool, setEditSchool] = useState('');
  const [editRotation, setEditRotation] = useState<TimetableRotation>('single');
  const [editWeekStyle, setEditWeekStyle] = useState<TimetableWeekStyle>('AB');
  const [editCurrentWeek, setEditCurrentWeek] = useState<TimetableWeekCode>('A');
  const [editSkipHolidays, setEditSkipHolidays] = useState(true);
  const [editShowOnMyDay, setEditShowOnMyDay] = useState(true);

  // Import modal state
  const [importModal, setImportModal] = useState<{
    open: boolean;
    childId?: string;
    mode: 'scan' | 'manual';
  }>({ open: false, mode: 'scan' });

  // Single lesson editor modal state
  const [lessonEditor, setLessonEditor] = useState<LessonEditorState | null>(null);
  const [savingLesson, setSavingLesson] = useState(false);
  const [addingKitKey, setAddingKitKey] = useState<string | null>(null);

  // Hospitality & Catering ingredients state (per-date only)
  const [expandedIngredientsKey, setExpandedIngredientsKey] = useState<string | null>(null);
  const [ingredientsDraft, setIngredientsDraft] = useState('');
  const [savingIngredientsKey, setSavingIngredientsKey] = useState<string | null>(null);
  const [ocrIngredientsKey, setOcrIngredientsKey] = useState<string | null>(null);
  const [ocrProgressText, setOcrProgressText] = useState('');
  const [modalIngDate, setModalIngDate] = useState<string>('');

  // Sheet for importing ingredients to CinnaNone shared list & My Day
  const [importSheet, setImportSheet] = useState<{
    open: boolean;
    timetable: SchoolTimetable;
    lesson: TimetableLesson;
    dateISO: string;
    pastedText: string;
    items: Array<{ id: string; text: string; checked: boolean }>;
    isSubmitting: boolean;
    ocrScanning: boolean;
    ocrProgress: string;
    showPastedInput: boolean;
    newItemText: string;
  } | null>(null);

  useBackNavigation({
    isOpen: Boolean(importSheet?.open),
    onClose: () => setImportSheet(null),
    modalKey: 'school-import-ingredients',
  });

  // Share sheet modal & in-app read-only preview state
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [draftHideTeachers, setDraftHideTeachers] = useState(false);
  const [draftHideSchool, setDraftHideSchool] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState<'link' | 'day' | 'week' | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [exportingShareImage, setExportingShareImage] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Keep selectedKey valid as timetables arrive or are deleted, defaulting to '__all__' when 2+ kids exist
  useEffect(() => {
    if (sortedTimetables.length === 0) {
      if (selectedKey !== '') setSelectedKey('');
      return;
    }
    if (!initialDefaultAppliedRef.current) {
      initialDefaultAppliedRef.current = true;
      if (sortedTimetables.length >= 2) {
        setSelectedKey('__all__');
        return;
      }
    }
    if (selectedKey === '__all__') {
      if (sortedTimetables.length < 2) {
        setSelectedKey(sortedTimetables[0].childId);
      }
      return;
    }
    if (!sortedTimetables.some((t) => t.childId === selectedKey)) {
      setSelectedKey(sortedTimetables.length >= 2 ? '__all__' : sortedTimetables[0].childId);
    }
  }, [sortedTimetables, selectedKey]);

  const activeTimetable = useMemo(
    () => sortedTimetables.find((t) => t.childId === selectedKey) ?? null,
    [sortedTimetables, selectedKey]
  );

  // Reset week offset & settings drawer when changing child
  useEffect(() => {
    if (skipNextWeekResetRef.current) {
      skipNextWeekResetRef.current = false;
    } else {
      setWeekOffset(0);
    }
    setSettingsOpen(false);
    setConfirmDelete(false);
    setShareOpen(false);
    setConfirmRotate(false);
  }, [selectedKey]);

  const openShareSheet = (tt: SchoolTimetable) => {
    setDraftHideTeachers(Boolean(tt.shareHideTeachers));
    setDraftHideSchool(Boolean(tt.shareHideSchool));
    setConfirmRotate(false);
    setCopiedFlag(null);
    setShareOpen(true);
  };

  const copyTextToClipboard = async (text: string, flag: 'link' | 'day' | 'week', okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFlag(flag);
      showToast(okMsg, 'success');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedFlag((prev) => (prev === flag ? null : prev));
      }, 2200);
    } catch {
      showToast('Could not copy automatically — select and copy the text manually.', 'error');
    }
  };

  const handleToggleSharePrivacy = async (
    tt: SchoolTimetable,
    next: { hideTeachers: boolean; hideSchool: boolean }
  ) => {
    setDraftHideTeachers(next.hideTeachers);
    setDraftHideSchool(next.hideSchool);
    if (!tt.shareToken || !PATTERNS.SHARE_TOKEN.test(tt.shareToken)) return;
    setShareBusy(true);
    try {
      await updateTimetableShareOptions(tt.id, next);
    } catch {
      setDraftHideTeachers(Boolean(tt.shareHideTeachers));
      setDraftHideSchool(Boolean(tt.shareHideSchool));
    } finally {
      setShareBusy(false);
    }
  };

  // Populate settings form when opening drawer
  const openSettingsDrawer = (tt: SchoolTimetable) => {
    const liveWeek = resolveActiveTimetableWeek(tt, todayISO, events);
    setEditChildId(tt.childId);
    setEditLabel(tt.label);
    setEditSchool(tt.schoolName);
    setEditRotation(tt.rotation);
    setEditWeekStyle(tt.weekStyle);
    setEditCurrentWeek(liveWeek);
    setEditSkipHolidays(tt.skipHolidayWeeks);
    setEditShowOnMyDay(tt.showOnMyDay);
    setConfirmDelete(false);
    setSettingsOpen(true);
  };

  const openImport = (opts?: { childId?: string; mode?: 'scan' | 'manual' }) => {
    setImportModal({
      open: true,
      childId: opts?.childId,
      mode: opts?.mode ?? 'scan',
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTimetable) return;
    if (!editChildId) {
      showToast('Choose which child this timetable belongs to.', 'error');
      return;
    }
    setSavingSettings(true);
    try {
      const childName = profileMap.get(editChildId)?.name ?? 'Child';
      await updateTimetable(activeTimetable.id, {
        childId: editChildId,
        label: editLabel,
        schoolName: editSchool,
        rotation: editRotation,
        weekStyle: editWeekStyle,
        anchorMonday: getMondayOfWeekISO(todayISO),
        anchorWeek: editRotation === 'two_week' ? editCurrentWeek : 'A',
        skipHolidayWeeks: editSkipHolidays,
        showOnMyDay: editShowOnMyDay,
        lessons: activeTimetable.lessons,
        sourceNote: activeTimetable.sourceNote,
        toastMessage: `Updated ${childName}'s timetable settings.`,
      });
      setSelectedKey(editChildId);
      setWeekOffset(0);
      setSettingsOpen(false);
    } catch {
      // Handled by context error logger / toast
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteActive = async () => {
    if (!activeTimetable) return;
    setDeleting(true);
    try {
      const childName = profileMap.get(activeTimetable.childId)?.name;
      await deleteTimetable(activeTimetable.id, childName);
      setSettingsOpen(false);
      setConfirmDelete(false);
    } catch {
      // Handled by context
    } finally {
      setDeleting(false);
    }
  };

  const handleFlipCurrentWeek = async (tt: SchoolTimetable) => {
    if (tt.rotation !== 'two_week' || flippingWeek) return;
    const liveWeek = resolveActiveTimetableWeek(tt, todayISO, events);
    const nextWeek: TimetableWeekCode = liveWeek === 'A' ? 'B' : 'A';
    const childName = profileMap.get(tt.childId)?.name ?? 'Child';
    setFlippingWeek(true);
    try {
      await calibrateTimetable(
        tt.id,
        {
          anchorMonday: getMondayOfWeekISO(todayISO),
          anchorWeek: nextWeek,
          skipHolidayWeeks: tt.skipHolidayWeeks,
          showOnMyDay: tt.showOnMyDay,
        },
        `${childName}: this week is now ${formatWeekLabel(nextWeek, tt.weekStyle)}.`
      );
      setWeekOffset(0);
    } catch {
      // Handled by context
    } finally {
      setFlippingWeek(false);
    }
  };

  const openAddLesson = (tt: SchoolTimetable, week: TimetableWeekCode, day: TimetableDayNumber) => {
    if (tt.lessons.length >= LIMITS.TIMETABLE_LESSONS_MAX) {
      showToast(`Timetables hold up to ${LIMITS.TIMETABLE_LESSONS_MAX} slots.`, 'error');
      return;
    }
    setModalIngDate('');
    setLessonEditor({
      open: true,
      timetableId: tt.id,
      isNew: true,
      draft: {
        id: makeSafeId('lsn'),
        week: tt.rotation === 'two_week' ? week : 'A',
        day,
        period: '',
        startTime: '',
        endTime: '',
        subject: '',
        room: '',
        teacher: '',
        kind: 'lesson',
      },
    });
  };

  const openEditLesson = (tt: SchoolTimetable, lesson: TimetableLesson) => {
    const existingDates = getAllLessonIngredientDates(lesson, todayISO);
    setModalIngDate(existingDates[0] || '');
    setLessonEditor({
      open: true,
      timetableId: tt.id,
      isNew: false,
      draft: { ...lesson },
    });
  };

  const handleSaveLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lessonEditor) return;
    const tt = timetables.find((t) => t.id === lessonEditor.timetableId);
    if (!tt) return;

    const cleaned = sanitizeTimetableLesson(lessonEditor.draft, lessonEditor.draft.week);
    if (!cleaned) {
      showToast('Enter a subject name for this lesson.', 'error');
      return;
    }
    if (tt.rotation === 'single') {
      cleaned.week = 'A';
    }

    const nextLessons = lessonEditor.isNew
      ? [...tt.lessons, cleaned]
      : tt.lessons.map((l) => (l.id === cleaned.id ? cleaned : l));

    setSavingLesson(true);
    try {
      const childName = profileMap.get(tt.childId)?.name ?? 'Child';
      await updateTimetable(tt.id, {
        childId: tt.childId,
        label: tt.label,
        schoolName: tt.schoolName,
        rotation: tt.rotation,
        weekStyle: tt.weekStyle,
        anchorMonday: tt.anchorMonday,
        anchorWeek: tt.anchorWeek,
        skipHolidayWeeks: tt.skipHolidayWeeks,
        showOnMyDay: tt.showOnMyDay,
        lessons: nextLessons,
        sourceNote: tt.sourceNote,
        toastMessage: lessonEditor.isNew
          ? `Added ${cleaned.subject} to ${childName}'s timetable.`
          : `Updated ${cleaned.subject}.`,
      });
      setLessonEditor(null);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save lesson. Please try again.'), 'error');
    } finally {
      setSavingLesson(false);
    }
  };

  const handleDeleteLesson = async () => {
    if (!lessonEditor || lessonEditor.isNew) return;
    const tt = timetables.find((t) => t.id === lessonEditor.timetableId);
    if (!tt) return;

    setSavingLesson(true);
    try {
      const nextLessons = tt.lessons.filter((l) => l.id !== lessonEditor.draft.id);
      await updateTimetable(tt.id, {
        childId: tt.childId,
        label: tt.label,
        schoolName: tt.schoolName,
        rotation: tt.rotation,
        weekStyle: tt.weekStyle,
        anchorMonday: tt.anchorMonday,
        anchorWeek: tt.anchorWeek,
        skipHolidayWeeks: tt.skipHolidayWeeks,
        showOnMyDay: tt.showOnMyDay,
        lessons: nextLessons,
        sourceNote: tt.sourceNote,
        toastMessage: `Removed ${lessonEditor.draft.subject}.`,
      });
      setLessonEditor(null);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not delete lesson. Please try again.'), 'error');
    } finally {
      setSavingLesson(false);
    }
  };

  const persistLessonPatch = async (
    tt: SchoolTimetable,
    lessonId: string,
    patch: Partial<TimetableLesson>,
    toastMessage?: string
  ) => {
    const nextLessons = tt.lessons.map((l) => {
      if (l.id !== lessonId) return l;
      const sanitized = sanitizeTimetableLesson({ ...l, ...patch }, l.week);
      return sanitized || l;
    });
    try {
      await updateTimetable(tt.id, {
        childId: tt.childId,
        label: tt.label,
        schoolName: tt.schoolName,
        rotation: tt.rotation,
        weekStyle: tt.weekStyle,
        anchorMonday: tt.anchorMonday,
        anchorWeek: tt.anchorWeek,
        skipHolidayWeeks: tt.skipHolidayWeeks,
        showOnMyDay: tt.showOnMyDay,
        lessons: nextLessons,
        sourceNote: tt.sourceNote,
        toastMessage,
      });
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save ingredient. Please try again.'), 'error');
      throw err;
    }
  };

  const buildPerDateIngredientsPatch = (
    lesson: TimetableLesson,
    targetISO: string,
    rawText: string
  ): Partial<TimetableLesson> => {
    const nextMap = sanitizeIngredientsByDate(lesson.ingredientsByDate, todayISO);
    if (
      lesson.ingredientsEnabled === true &&
      Array.isArray(lesson.ingredientsDates) &&
      parseIngredientsLines(lesson.ingredientsText).length > 0
    ) {
      const legacyText = formatIngredientsText(lesson.ingredientsText || '');
      for (const legDate of sanitizeIngredientDates(lesson.ingredientsDates, todayISO)) {
        if (legDate !== targetISO && !nextMap[legDate] && legacyText) {
          nextMap[legDate] = legacyText;
        }
      }
    }
    const cleaned = formatIngredientsText(rawText);
    if (cleaned) {
      nextMap[targetISO] = cleaned;
    } else {
      delete nextMap[targetISO];
    }
    return {
      ingredientsEnabled: false,
      ingredientsText: '',
      ingredientsDates: [],
      ingredientsByDate: nextMap,
    };
  };

  const handleToggleExpandIngredients = (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    targetDateISO: string
  ) => {
    const key = `${tt.id}-${lesson.id}-${targetDateISO}`;
    if (expandedIngredientsKey === key) {
      setExpandedIngredientsKey(null);
    } else {
      setExpandedIngredientsKey(key);
      const existing = getLessonIngredientsForDate(lesson, targetDateISO, todayISO);
      setIngredientsDraft(existing?.rawText || '');
    }
  };

  const handleSaveIngredientsForDate = async (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    targetDateISO: string,
    overrideText?: string
  ) => {
    if (!PATTERNS.DATE.test(targetDateISO) || targetDateISO < todayISO) return;
    const key = `${tt.id}-${lesson.id}-${targetDateISO}`;
    if (savingIngredientsKey === key) return;
    const nextText = formatIngredientsText(
      typeof overrideText === 'string' ? overrideText : ingredientsDraft
    );
    const patch = buildPerDateIngredientsPatch(lesson, targetDateISO, nextText);

    setSavingIngredientsKey(key);
    try {
      await persistLessonPatch(
        tt,
        lesson.id,
        patch,
        nextText
          ? `Saved ingredients for ${formatShortDate(targetDateISO)}.`
          : `Removed ingredients for ${formatShortDate(targetDateISO)}.`
      );
      setIngredientsDraft(nextText);
      if (!nextText && expandedIngredientsKey === key) {
        setExpandedIngredientsKey(null);
      }
    } catch {
      // handled by context
    } finally {
      setSavingIngredientsKey(null);
    }
  };

  const handleScanIngredientsFile = async (
    file: File,
    target:
      | { mode: 'card'; tt: SchoolTimetable; lesson: TimetableLesson; targetDateISO: string }
      | { mode: 'modal'; targetDateISO: string }
  ) => {
    if (!PATTERNS.DATE.test(target.targetDateISO) || target.targetDateISO < todayISO) {
      showToast('Select a calendar date first before importing ingredients.', 'error');
      return;
    }
    const busyKey =
      target.mode === 'modal'
        ? '__modal__'
        : `${target.tt.id}-${target.lesson.id}-${target.targetDateISO}`;
    setOcrIngredientsKey(busyKey);
    setOcrProgressText('Preparing screenshot…');
    try {
      const { scanIngredientsScreenshotOffline } = await import('../utils/offlineOcr');
      const res = await scanIngredientsScreenshotOffline(file, (info) => {
        setOcrProgressText(info.status);
      });
      if (!res.text) {
        showToast(res.note, 'error');
        return;
      }
      if (target.mode === 'modal') {
        setLessonEditor((prev) => {
          if (!prev) return null;
          const curForDate =
            getLessonIngredientsForDate(prev.draft, target.targetDateISO, todayISO)?.rawText || '';
          const merged = curForDate
            ? formatIngredientsText(`${curForDate}\n${res.text}`)
            : res.text;
          const patch = buildPerDateIngredientsPatch(prev.draft, target.targetDateISO, merged);
          return {
            ...prev,
            draft: {
              ...prev.draft,
              ...patch,
            },
          };
        });
      } else {
        const curForDate =
          expandedIngredientsKey === busyKey
            ? ingredientsDraft.trim()
            : getLessonIngredientsForDate(target.lesson, target.targetDateISO, todayISO)?.rawText ||
              '';
        const merged = curForDate
          ? formatIngredientsText(`${curForDate}\n${res.text}`)
          : res.text;
        const patch = buildPerDateIngredientsPatch(target.lesson, target.targetDateISO, merged);
        setExpandedIngredientsKey(busyKey);
        setIngredientsDraft(merged);
        await persistLessonPatch(target.tt, target.lesson.id, patch, res.note);
      }
      showToast(res.note, 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not read that screenshot offline.',
        'error'
      );
    } finally {
      setOcrIngredientsKey(null);
      setOcrProgressText('');
    }
  };

  const openImportIngredientsSheet = (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    preferredDateISO?: string
  ) => {
    const upcoming = getUpcomingLessonDates(lesson, tt, {
      fromISO: todayISO,
      events,
      publicBankHolidays,
      allChildIds,
      maxDates: 6,
    });
    const targetDate =
      preferredDateISO && PATTERNS.DATE.test(preferredDateISO) && preferredDateISO >= todayISO
        ? preferredDateISO
        : (upcoming[0] || getNextWeekdayISO(lesson.day, todayISO));

    const existing = getLessonIngredientsForDate(lesson, targetDate, todayISO);
    const existingLines = existing ? parseIngredientsForImport(existing.rawText) : [];
    const items = existingLines.map((t) => ({
      id: makeSafeId('ing'),
      text: t,
      checked: true,
    }));

    setImportSheet({
      open: true,
      timetable: tt,
      lesson,
      dateISO: targetDate,
      pastedText: existing?.rawText || '',
      items,
      isSubmitting: false,
      ocrScanning: false,
      ocrProgress: '',
      showPastedInput: items.length === 0,
      newItemText: '',
    });
  };

  const handleImportSheetDateChange = (newDateISO: string) => {
    if (!importSheet || !PATTERNS.DATE.test(newDateISO) || newDateISO < todayISO) return;
    const existing = getLessonIngredientsForDate(importSheet.lesson, newDateISO, todayISO);
    if (existing && importSheet.items.length === 0) {
      const lines = parseIngredientsForImport(existing.rawText);
      setImportSheet((prev) =>
        prev
          ? {
              ...prev,
              dateISO: newDateISO,
              pastedText: existing.rawText,
              items: lines.map((t) => ({ id: makeSafeId('ing'), text: t, checked: true })),
              showPastedInput: lines.length === 0,
            }
          : null
      );
    } else {
      setImportSheet((prev) => (prev ? { ...prev, dateISO: newDateISO } : null));
    }
  };

  const handleScanImportSheetFile = async (file: File) => {
    if (!importSheet) return;
    setImportSheet((prev) =>
      prev ? { ...prev, ocrScanning: true, ocrProgress: 'Reading photo…' } : null
    );
    try {
      const { scanIngredientsScreenshotOffline } = await import('../utils/offlineOcr');
      const res = await scanIngredientsScreenshotOffline(file, (info) => {
        setImportSheet((prev) => (prev ? { ...prev, ocrProgress: info.status } : null));
      });
      if (!res.text) {
        showToast(res.note, 'error');
        return;
      }
      const parsed = parseIngredientsForImport(res.text);
      setImportSheet((prev) => {
        if (!prev) return null;
        const newItems = parsed.map((t) => ({
          id: makeSafeId('ing'),
          text: t,
          checked: true,
        }));
        const existingTexts = new Set(prev.items.map((i) => i.text.toLowerCase()));
        const uniqueAdditions = newItems.filter((i) => !existingTexts.has(i.text.toLowerCase()));
        return {
          ...prev,
          pastedText: prev.pastedText ? `${prev.pastedText}\n${res.text}` : res.text,
          items: [...prev.items, ...uniqueAdditions],
          showPastedInput: false,
        };
      });
      showToast(res.note, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not read screenshot.', 'error');
    } finally {
      setImportSheet((prev) =>
        prev ? { ...prev, ocrScanning: false, ocrProgress: '' } : null
      );
    }
  };

  const handleSplitPastedText = () => {
    if (!importSheet || !importSheet.pastedText.trim()) return;
    const parsed = parseIngredientsForImport(importSheet.pastedText);
    if (parsed.length === 0) return;
    const newItems = parsed.map((t) => ({
      id: makeSafeId('ing'),
      text: t,
      checked: true,
    }));
    setImportSheet((prev) =>
      prev ? { ...prev, items: newItems, showPastedInput: false } : null
    );
  };

  const handleSubmitImportSheet = async () => {
    if (!importSheet || importSheet.isSubmitting) return;
    const checkedItems = importSheet.items
      .filter((i) => i.checked && i.text.trim())
      .map((i) => i.text.trim());

    if (checkedItems.length === 0) {
      showToast('Select at least one ingredient to send to the shopping list.', 'error');
      return;
    }

    setImportSheet((prev) => (prev ? { ...prev, isSubmitting: true } : null));
    const tt = importSheet.timetable;
    const lesson = importSheet.lesson;
    const targetDateISO = importSheet.dateISO;
    const childProfile = profileMap.get(tt.childId);
    const childName = childProfile?.name || 'Child';
    const childColor = childProfile?.color || 'blue';
    const lessonTitle = `${lesson.subject} · ${formatWeekdayWithDate(targetDateISO)}`;

    try {
      // 1. Send items to Firestore shared familyLists (CinnaNone)
      const count = await sendIngredientsToFamilyList({
        childId: tt.childId,
        childName,
        memberColour: childColor,
        lessonSubject: lesson.subject,
        lessonTitle,
        dateISO: targetDateISO,
        items: checkedItems,
      });

      // 2. Save items to lesson's preparation checklist in RememberThings
      const patch = buildPerDateIngredientsPatch(lesson, targetDateISO, checkedItems.join('\n'));
      await persistLessonPatch(tt, lesson.id, patch);

      // 3. Create or update matching school reminder so My Day reminds us to pack them
      const lessonSubjLower = lesson.subject.trim().toLowerCase();
      const existingRem = reminders.find(
        (r) =>
          !r.completed &&
          r.topic === 'school' &&
          r.dueDate === targetDateISO &&
          r.memberIds.includes(tt.childId) &&
          r.title.toLowerCase().includes(lessonSubjLower)
      );
      const remNotes = checkedItems.join(', ');
      if (existingRem) {
        await updateReminder(existingRem.id, {
          title: existingRem.title,
          topic: 'school',
          dueDate: targetDateISO,
          pinned: existingRem.pinned,
          completed: false,
          memberIds: existingRem.memberIds,
          notes: remNotes,
          recurrence: existingRem.recurrence,
          recurrenceConfig: existingRem.recurrenceConfig,
        });
      } else {
        await addReminder({
          title: `Pack ${lesson.subject} ingredients (${childName})`,
          topic: 'school',
          dueDate: targetDateISO,
          pinned: false,
          memberIds: [tt.childId],
          notes: remNotes,
          recurrence: 'none',
        });
      }

      showToast(
        `Sent ${count} ${count === 1 ? 'ingredient' : 'ingredients'} to ${childName}'s shopping list & My Day.`,
        'success'
      );
      setImportSheet(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not import ingredients to shopping list.',
        'error'
      );
      setImportSheet((prev) => (prev ? { ...prev, isSubmitting: false } : null));
    }
  };

  const hasMatchingKitReminder = (childId: string, reminderTitle: string, dayName: string) => {
    const titleLower = reminderTitle.toLowerCase();
    const dayLower = dayName.toLowerCase();
    return reminders.some(
      (r) =>
        !r.completed &&
        r.topic === 'school' &&
        (r.memberIds.length === 0 || r.memberIds.includes(childId)) &&
        r.title.toLowerCase().includes(titleLower) &&
        (r.notes.toLowerCase().includes(dayLower) || r.title.toLowerCase().includes(dayLower))
    );
  };

  const handleCreateKitReminder = async (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    reminderTitle: string
  ) => {
    const key = `${tt.id}-${lesson.id}`;
    if (addingKitKey) return;
    const childName = profileMap.get(tt.childId)?.name ?? 'Child';
    const dayMeta = TIMETABLE_DAYS.find((d) => d.day === lesson.day) ?? TIMETABLE_DAYS[0];

    // Check if the same practical subject happens in both weeks on this weekday
    const inBothWeeks =
      tt.rotation === 'single' ||
      tt.lessons.some(
        (other) =>
          other.day === lesson.day &&
          other.week !== lesson.week &&
          other.subject.trim().toLowerCase() === lesson.subject.trim().toLowerCase()
      );

    const isFortnightly = tt.rotation === 'two_week' && !inBothWeeks;
    const rawAnchor = getNextWeekdayISO(lesson.day, todayISO);
    const rule = isFortnightly ? 'fortnightly' : 'weekly';
    const config = {
      interval: isFortnightly ? 2 : 1,
      unit: 'week' as const,
      weekdays: [dayMeta.code],
      endType: 'never' as const,
      endDate: '',
      endCount: 0,
    };

    const resolved = resolveNextTermTimeSchoolDate(
      rawAnchor,
      rule,
      config,
      [tt.childId],
      events,
      publicBankHolidays,
      { includeAnchor: true, allChildIds }
    );

    const weekSuffix =
      isFortnightly ? ` (${formatWeekLabel(lesson.week, tt.weekStyle)})` : '';
    const noteParts = [
      `${dayMeta.full}${weekSuffix}`,
      lesson.subject,
      lesson.startTime ? `at ${lesson.startTime}` : '',
      lesson.room ? `Room ${lesson.room}` : '',
    ].filter(Boolean);

    setAddingKitKey(key);
    try {
      await addReminder({
        title: `${reminderTitle} (${dayMeta.short})`,
        topic: 'school',
        dueDate: resolved.nextDate,
        pinned: false,
        memberIds: [tt.childId],
        notes: noteParts.join(' · '),
        recurrence: rule,
        recurrenceConfig: config,
        toastMessage: `Added ${isFortnightly ? 'fortnightly' : 'weekly'} reminder for ${childName}.`,
      });
    } catch {
      // Handled by context
    } finally {
      setAddingKitKey(null);
    }
  };

  // Household members eligible to link in Settings (children listed first, excludes extended family)
  const linkableProfiles = useMemo(() => {
    return profiles
      .filter((p) => isSelectablePillRole(p.role))
      .sort((a, b) => {
        if (a.role === 'child' && b.role !== 'child') return -1;
        if (a.role !== 'child' && b.role === 'child') return 1;
        return a.name.localeCompare(b.name);
      });
  }, [profiles]);

  const filterLessonKind = (l: TimetableLesson) =>
    showBreaksAndReg || (l.kind !== 'break' && l.kind !== 'registration');

  const currentMondayISO = useMemo(() => getMondayOfWeekISO(todayISO), [todayISO]);
  const displayedMondayISO = useMemo(
    () => addDaysISO(currentMondayISO, weekOffset * 7),
    [currentMondayISO, weekOffset]
  );
  const displayedWeekDates = useMemo(
    () => getWeekDatesISO(displayedMondayISO),
    [displayedMondayISO]
  );
  const displayedWeekRangeLabel = useMemo(
    () => getWeekDateRangeLabel(displayedMondayISO),
    [displayedMondayISO]
  );

  const activeLiveWeek: TimetableWeekCode = useMemo(
    () =>
      activeTimetable ? resolveActiveTimetableWeek(activeTimetable, todayISO, events) : 'A',
    [activeTimetable, todayISO, events]
  );
  const displayedWeek: TimetableWeekCode = useMemo(
    () =>
      activeTimetable
        ? resolveActiveTimetableWeek(activeTimetable, displayedMondayISO, events)
        : 'A',
    [activeTimetable, displayedMondayISO, events]
  );

  const displayedWeekDayOffMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findSchoolDayOffReason>>();
    const childIdsToCheck = new Set<string>();
    if (activeTimetable?.childId) childIdsToCheck.add(activeTimetable.childId);
    if (selectedKey === '__all__') {
      for (const tt of timetables) {
        if (tt.childId) childIdsToCheck.add(tt.childId);
      }
    }
    for (const childId of childIdsToCheck) {
      for (const iso of displayedWeekDates) {
        map.set(
          `${childId}|${iso}`,
          findSchoolDayOffReason(iso, [childId], events, publicBankHolidays, allChildIds)
        );
      }
    }
    return map;
  }, [activeTimetable?.childId, selectedKey, timetables, displayedWeekDates, events, publicBankHolidays, allChildIds]);

  const jumpToWeekCode = (targetWeek: TimetableWeekCode) => {
    if (!activeTimetable || activeTimetable.rotation !== 'two_week') return;
    if (displayedWeek === targetWeek) return;
    const nextCandidate = addDaysISO(displayedMondayISO, 7);
    if (resolveActiveTimetableWeek(activeTimetable, nextCandidate, events) === targetWeek) {
      setWeekOffset((o) => o + 1);
      return;
    }
    const prevCandidate = addDaysISO(displayedMondayISO, -7);
    if (resolveActiveTimetableWeek(activeTimetable, prevCandidate, events) === targetWeek) {
      setWeekOffset((o) => o - 1);
      return;
    }
    setWeekOffset((o) => o + 1);
  };

  const activeTodayOffReason = useMemo(() => {
    if (!activeTimetable || !todayWeekday || weekOffset !== 0) return null;
    return findSchoolDayOffReason(
      todayISO,
      [activeTimetable.childId],
      events,
      publicBankHolidays,
      allChildIds
    );
  }, [activeTimetable, todayWeekday, weekOffset, todayISO, events, publicBankHolidays, allChildIds]);

  const activeLessonsForWeek = useMemo(() => {
    if (!activeTimetable) return [];
    return sortTimetableLessons(
      activeTimetable.lessons.filter(
        (l) =>
          (activeTimetable.rotation === 'single' ? true : l.week === displayedWeek) &&
          filterLessonKind(l)
      )
    );
  }, [activeTimetable, displayedWeek, showBreaksAndReg]);

  const hiddenBreaksCount = useMemo(() => {
    if (!activeTimetable) return 0;
    return activeTimetable.lessons.filter(
      (l) =>
        (activeTimetable.rotation === 'single' ? true : l.week === displayedWeek) &&
        (l.kind === 'break' || l.kind === 'registration')
    ).length;
  }, [activeTimetable, displayedWeek]);

  const lessonsByDay = useMemo(() => {
    const map = new Map<TimetableDayNumber, TimetableLesson[]>();
    for (const d of TIMETABLE_DAYS) map.set(d.day, []);
    for (const l of activeLessonsForWeek) {
      map.get(l.day)?.push(l);
    }
    return map;
  }, [activeLessonsForWeek]);

  const renderCateringIngredientsBox = (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    compact = false,
    columnDateISO?: string
  ) => {
    if (!isCateringSubject(lesson.subject, lesson.kind)) return null;

    if (columnDateISO) {
      const resolvedForDate = getLessonIngredientsForDate(lesson, columnDateISO, todayISO);
      const hasIngredients = Boolean(resolvedForDate && resolvedForDate.items.length > 0);

      const key = `${tt.id}-${lesson.id}-${columnDateISO}`;
      const expanded = expandedIngredientsKey === key;
      const savingThis = savingIngredientsKey === key;
      const scanningThis = ocrIngredientsKey === key;
      const fileInputId = `ing-ocr-${key}`;

      return (
        <div
          className={`${compact ? 'mt-1.5 pt-1.5' : 'mt-2 pt-2'} border-t border-[#F0EADA] dark:border-[#223250] space-y-1.5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            {hasIngredients && resolvedForDate ? (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => handleToggleExpandIngredients(tt, lesson, columnDateISO)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-800 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/65 transition-colors"
              >
                <ChefHat className="w-3 h-3 shrink-0" />
                <span>
                  Ingredients · {resolvedForDate.items.length}{' '}
                  {resolvedForDate.items.length === 1 ? 'item' : 'items'}
                </span>
                {expanded ? (
                  <ChevronUp className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => openImportIngredientsSheet(tt, lesson, columnDateISO)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 transition-colors"
              title="Import ingredients from school message into CinnaNone family shopping list & My Day"
            >
              <ShoppingBag className="w-3 h-3 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span>{hasIngredients ? 'Import to list' : 'Import ingredients to list'}</span>
            </button>
          </div>

          {expanded && hasIngredients && (
            <div className="p-2.5 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-200 tabular-nums">
                  Needed on {formatShortDate(columnDateISO)}
                </span>
                <button
                  type="button"
                  disabled={savingThis || scanningThis}
                  onClick={() =>
                    void handleSaveIngredientsForDate(tt, lesson, columnDateISO, '')
                  }
                  className="text-[10px] font-medium text-rose-700 dark:text-rose-400 hover:underline disabled:opacity-60"
                >
                  Remove date
                </button>
              </div>

              <textarea
                rows={3}
                maxLength={LIMITS.TIMETABLE_INGREDIENTS_MAX}
                value={ingredientsDraft}
                onChange={(e) => setIngredientsDraft(e.target.value)}
                placeholder="Enter one ingredient per line"
                aria-label={`Ingredients for ${lesson.subject} on ${formatShortDate(columnDateISO)}`}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
              />

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div>
                  <input
                    id={fileInputId}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) {
                        void handleScanIngredientsFile(f, {
                          mode: 'card',
                          tt,
                          lesson,
                          targetDateISO: columnDateISO,
                        });
                      }
                    }}
                  />
                  <label
                    htmlFor={fileInputId}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2B47] cursor-pointer ${
                      scanningThis ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    {scanningThis ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Upload className="w-3 h-3" />
                    )}
                    <span>{scanningThis ? ocrProgressText || 'Reading…' : 'Import screenshot'}</span>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={savingThis || scanningThis}
                  onClick={() =>
                    void handleSaveIngredientsForDate(tt, lesson, columnDateISO)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-60"
                >
                  {savingThis ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Check className="w-3 h-3" />
                  )}
                  Save
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    // Overview without a specific column date
    const savedUpcomingDates = getAllLessonIngredientDates(lesson, todayISO);

    return (
      <div
        className={`${compact ? 'mt-1.5 pt-1.5' : 'mt-2 pt-2'} border-t border-[#F0EADA] dark:border-[#223250] flex flex-wrap items-center justify-between gap-1.5`}
      >
        {savedUpcomingDates.length > 0 ? (
          <div className="flex items-center gap-1.5">
            <ChefHat className="w-3 h-3 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 tabular-nums">
              Ingredients: {savedUpcomingDates.map((d) => formatShortDate(d)).join(', ')}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-stone-500 dark:text-stone-400 flex items-center gap-1">
            <ChefHat className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
            Food lesson
          </span>
        )}
        <button
          type="button"
          onClick={() => openImportIngredientsSheet(tt, lesson)}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 transition-colors"
          title="Import ingredients from school message into CinnaNone family shopping list & My Day"
        >
          <ShoppingBag className="w-3 h-3 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>Import ingredients to list</span>
        </button>
      </div>
    );
  };

  const renderLessonRowMobile = (
    tt: SchoolTimetable,
    lesson: TimetableLesson,
    columnDateISO?: string
  ) => {
    const timeRange = formatLessonTimeRange(lesson);
    const isMuted = lesson.kind === 'break' || lesson.kind === 'registration';
    const kitCue = detectPracticalKitCue(lesson.subject, lesson.kind);
    const dayMeta = TIMETABLE_DAYS.find((d) => d.day === lesson.day) ?? TIMETABLE_DAYS[0];
    const alreadyReminded = kitCue
      ? hasMatchingKitReminder(tt.childId, kitCue.reminderTitle, dayMeta.short)
      : false;
    const isAddingThis = addingKitKey === `${tt.id}-${lesson.id}`;
    const isHighlighted = highlightedLessonId === lesson.id;

    return (
      <div
        data-lesson-id={lesson.id}
        key={lesson.id}
        className={`px-3.5 py-2.5 rounded-xl transition-all duration-300 ${
          isHighlighted
            ? 'ring-2 ring-brand-500 dark:ring-gold-400 bg-brand-50/90 dark:bg-brand-950/60 shadow-md'
            : isMuted
            ? 'bg-[#FAF7EE]/70 dark:bg-[#111A2B]/60 text-stone-500 dark:text-stone-400'
            : 'hover:bg-[#FAF7EE] dark:hover:bg-[#1A2742]'
        }`}
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => openEditLesson(tt, lesson)}
            className="flex-1 min-w-0 text-left flex items-start gap-3"
          >
            <div className="w-[78px] shrink-0 pt-0.5">
              {timeRange ? (
                <p className="text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums leading-tight">
                  {timeRange}
                </p>
              ) : (
                <p className="text-xs text-stone-400 dark:text-stone-500 leading-tight">—</p>
              )}
              {lesson.period && (
                <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                  {lesson.period}
                </p>
              )}
            </div>

            <div className="flex-1 min-w-0">
              <p
                className={`text-sm leading-snug ${
                  isMuted
                    ? 'font-medium text-stone-600 dark:text-stone-300'
                    : 'font-semibold text-stone-900 dark:text-stone-100'
                }`}
              >
                <span>{lesson.subject}</span>
                {lesson.room && (
                  <span className="font-medium text-stone-600 dark:text-stone-300">
                    {' · '}
                    {formatRoomLabel(lesson.room)}
                  </span>
                )}
                {lesson.kind === 'club' && (
                  <span className="text-[11px] font-medium text-brand-700 dark:text-gold-400">
                    {' · club'}
                  </span>
                )}
                {kitCue && (
                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                    {' · '}
                    {kitCue.label}
                  </span>
                )}
              </p>
              {lesson.teacher && (
                <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                  {lesson.teacher}
                </p>
              )}
            </div>
          </button>

          {kitCue && (
            <button
              type="button"
              disabled={alreadyReminded || isAddingThis}
              onClick={() => void handleCreateKitReminder(tt, lesson, kitCue.reminderTitle)}
              title={
                alreadyReminded
                  ? 'Kit reminder already set'
                  : `Create recurring reminder: ${kitCue.reminderTitle}`
              }
              className={`shrink-0 self-center inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors min-h-[36px] ${
                alreadyReminded
                  ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'text-brand-700 dark:text-gold-400 hover:bg-[#F1EBD9] dark:hover:bg-[#223456]'
              }`}
            >
              {isAddingThis ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : alreadyReminded ? (
                <>
                  <Check className="w-3 h-3" />
                  Set
                </>
              ) : (
                <>
                  <BellPlus className="w-3 h-3" />
                  Remind
                </>
              )}
            </button>
          )}
        </div>

        {renderCateringIngredientsBox(tt, lesson, false, columnDateISO)}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* EMPTY STATE */}
      {sortedTimetables.length === 0 ? (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-5 sm:p-7">
          <div className="max-w-xl space-y-3">
            <h2 className="font-display text-lg sm:text-xl font-bold text-stone-900 dark:text-stone-50">
              Kids&apos; school lesson timetables
            </h2>
            <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
              Upload screenshots from SIMS ID or the SIMS Parent app and link each timetable to a
              child by name. Supports both 1-week and 2-week rotating (A/B or 1/2) schedules, with
              subject, time, room, and teacher—and full manual editing.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => openImport({ childId: childProfiles[0]?.id, mode: 'scan' })}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] transition-colors min-h-[44px]"
              >
                <ImagePlus className="w-4 h-4" />
                Import SIMS ID screenshot
              </button>
              <button
                type="button"
                onClick={() => openImport({ childId: childProfiles[0]?.id, mode: 'manual' })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-sm font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] transition-colors min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Add manually
              </button>
            </div>

            {childProfiles.length > 0 && (
              <div className="pt-3 border-t border-[#ECE6D6] dark:border-[#223250]">
                <p className="text-xs text-stone-500 dark:text-stone-400 mb-2">
                  Quick start for a child:
                </p>
                <div className="flex flex-wrap gap-2">
                  {childProfiles.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => openImport({ childId: child.id, mode: 'scan' })}
                      className="inline-flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-xl bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] hover:border-[#203151] dark:hover:border-[#FFCB15] text-xs font-medium text-stone-800 dark:text-stone-100 transition-colors min-h-[38px]"
                    >
                      <ChildAvatar profile={child} size="xs" />
                      <span>Set up {child.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="text-xs text-stone-400 dark:text-stone-500 pt-1">
              Screenshots are read to extract lessons and are not stored afterwards.
            </p>
          </div>
        </section>
      ) : (
        <>
          {/* COMPACT CHILD DROPDOWN & IMPORT CONTROL */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Choose child timetable"
              value={selectedKey}
              onChange={(e) => {
                const val = e.target.value;
                if (val.startsWith('__add__:')) {
                  openImport({ childId: val.slice('__add__:'.length), mode: 'scan' });
                } else {
                  setSelectedKey(val);
                }
              }}
              className="min-h-[36px] max-w-full px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-800 dark:text-stone-100"
            >
              {sortedTimetables.length >= 2 && (
                <option value="__all__">All kids ({sortedTimetables.length})</option>
              )}
              {sortedTimetables.map((tt) => {
                const prof = profileMap.get(tt.childId);
                const name = prof?.name || 'Child';
                return (
                  <option key={tt.id} value={tt.childId}>
                    {name}
                    {tt.label ? ` · ${tt.label}` : ''}
                  </option>
                );
              })}
              {childrenWithoutTimetable.map((child) => (
                <option key={child.id} value={`__add__:${child.id}`}>
                  + Set up {child.name} timetable
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                openImport({
                  childId:
                    activeTimetable?.childId ??
                    childrenWithoutTimetable[0]?.id ??
                    childProfiles[0]?.id,
                  mode: 'scan',
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] transition-colors shrink-0"
            >
              <ImagePlus className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
              Import SIMS
            </button>
          </div>

          {/* ALL KIDS SIDE-BY-SIDE DAY VIEW */}
          {selectedKey === '__all__' && sortedTimetables.length >= 2 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                    <button
                      type="button"
                      onClick={() => setWeekOffset((o) => o - 1)}
                      aria-label="Previous week"
                      className="p-1.5 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1E2E4D] min-h-[34px]"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeekOffset(0)}
                      className={`px-2.5 py-1 rounded-lg font-semibold tabular-nums transition-colors ${
                        weekOffset === 0
                          ? 'bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422]'
                          : 'text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1E2E4D]'
                      }`}
                    >
                      {weekOffset === 0 ? `This week · ${displayedWeekRangeLabel}` : displayedWeekRangeLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeekOffset((o) => o + 1)}
                      aria-label="Next week"
                      className="p-1.5 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1E2E4D] min-h-[34px]"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-5 gap-1 p-1 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl w-full sm:w-[400px]">
                    {TIMETABLE_DAYS.map((d) => {
                      const colISO = displayedWeekDates[d.day - 1];
                      const isSelected = selectedDay === d.day;
                      const isToday = colISO === todayISO;
                      const dayNum = Number(colISO.slice(8, 10));
                      return (
                        <button
                          key={d.day}
                          type="button"
                          onClick={() => setSelectedDay(d.day)}
                          className={`min-h-[44px] px-1.5 py-1 rounded-lg text-xs font-semibold transition-colors flex flex-col items-center justify-center ${
                            isSelected
                              ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                              : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                          }`}
                        >
                          <span>{d.short}</span>
                          <span
                            className={`text-[10px] tabular-nums leading-none mt-0.5 ${
                              isToday
                                ? 'font-bold text-[#203151] dark:text-[#FFCB15]'
                                : 'text-stone-400 dark:text-stone-500'
                            }`}
                          >
                            {dayNum}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showBreaksAndReg}
                    onChange={(e) => setShowBreaksAndReg(e.target.checked)}
                    className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                  />
                  Show breaks &amp; reg
                </label>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {sortedTimetables.map((tt) => {
                  const prof = profileMap.get(tt.childId);
                  const name = prof?.name || 'Child';
                  const selectedColISO = displayedWeekDates[selectedDay - 1];
                  const weekCode = resolveActiveTimetableWeek(tt, selectedColISO, events);
                  const dayLessons = sortTimetableLessons(
                    tt.lessons.filter(
                      (l) =>
                        l.day === selectedDay &&
                        (tt.rotation === 'single' ? true : l.week === weekCode) &&
                        filterLessonKind(l)
                    )
                  );
                  const offReason =
                    displayedWeekDayOffMap.get(`${tt.childId}|${selectedColISO}`) ?? null;

                  return (
                    <section
                      key={tt.id}
                      className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ChildAvatar profile={prof} size="sm" />
                          <div className="min-w-0">
                            <h3 className="font-display text-sm font-bold text-stone-900 dark:text-stone-50 truncate">
                              {name}
                            </h3>
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums">
                              {[
                                formatWeekdayWithDate(selectedColISO),
                                tt.rotation === 'two_week'
                                  ? formatWeekLabel(weekCode, tt.weekStyle)
                                  : '',
                                `${dayLessons.length} ${dayLessons.length === 1 ? 'slot' : 'slots'}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedKey(tt.childId)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap shrink-0"
                        >
                          Full week
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {offReason ? (
                        <div className="px-4 py-6 text-center text-sm opacity-60 text-slate-400">
                          No lessons - {offReason.title}
                        </div>
                      ) : dayLessons.length === 0 ? (
                        <div className="px-4 py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                          No lessons listed for {formatWeekdayWithDate(selectedColISO)}.
                        </div>
                      ) : (
                        <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                          {dayLessons.map((lsn) => renderLessonRowMobile(tt, lsn, selectedColISO))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {/* SINGLE CHILD TIMETABLE VIEW */}
          {activeTimetable && selectedKey !== '__all__' && (
            <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
              {/* Child identity header */}
              <div className="px-3.5 sm:px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChildAvatar profile={profileMap.get(activeTimetable.childId)} size="md" />
                    <div className="min-w-0">
                      <h2 className="font-display text-base font-bold text-stone-900 dark:text-stone-50 truncate">
                        {profileMap.get(activeTimetable.childId)?.name || 'Child'}&apos;s
                        timetable
                      </h2>
                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                        {[
                          activeTimetable.label,
                          activeTimetable.schoolName,
                          activeTimetable.rotation === 'two_week'
                            ? `2-week · ${formatWeekLabel(activeLiveWeek, activeTimetable.weekStyle)} this week`
                            : '1-week cycle',
                          `${activeTimetable.lessons.filter((l) => l.kind !== 'break' && l.kind !== 'registration').length} lessons`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openAddLesson(activeTimetable, displayedWeek, selectedDay)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1E2E4D] transition-colors min-h-[32px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add lesson
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openImport({ childId: activeTimetable.childId, mode: 'scan' })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1E2E4D] transition-colors min-h-[32px]"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      Update via scan
                    </button>
                    <button
                      type="button"
                      onClick={() => openShareSheet(activeTimetable)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors min-h-[32px] ${
                        activeTimetable.shareToken
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50'
                          : 'border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1E2E4D]'
                      }`}
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      {activeTimetable.shareToken ? 'Shared' : 'Share'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        settingsOpen
                          ? setSettingsOpen(false)
                          : openSettingsDrawer(activeTimetable)
                      }
                      aria-expanded={settingsOpen}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors min-h-[32px] ${
                        settingsOpen
                          ? 'bg-[#1D2939] dark:bg-[#223456] border-[#1D2939] dark:border-[#3D5580] text-white'
                          : 'border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1E2E4D]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Settings
                    </button>
                  </div>
                </div>

                {/* Week date stepper + Week A/B switcher */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center gap-1 p-0.5 bg-[#FAF7EE] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                      <button
                        type="button"
                        onClick={() => setWeekOffset((o) => o - 1)}
                        aria-label="Previous week"
                        className="p-1.5 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D] min-h-[34px]"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setWeekOffset(0)}
                        className={`px-2.5 py-1 rounded-lg font-semibold tabular-nums transition-colors whitespace-nowrap ${
                          weekOffset === 0
                            ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                            : 'text-stone-700 dark:text-stone-200 hover:bg-white/70 dark:hover:bg-[#152036]'
                        }`}
                      >
                        {weekOffset === 0
                          ? `This week · ${displayedWeekRangeLabel}`
                          : displayedWeekRangeLabel}
                      </button>
                      <button
                        type="button"
                        onClick={() => setWeekOffset((o) => o + 1)}
                        aria-label="Next week"
                        className="p-1.5 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D] min-h-[34px]"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {activeTimetable.rotation === 'two_week' && (
                      <>
                        <div className="inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
                          {(['A', 'B'] as const).map((wk) => {
                            const isSelected = displayedWeek === wk;
                            const isCurrent = activeLiveWeek === wk && weekOffset === 0;
                            return (
                              <button
                                key={wk}
                                type="button"
                                onClick={() => jumpToWeekCode(wk)}
                                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap ${
                                  isSelected
                                    ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                                }`}
                              >
                                {formatWeekLabel(wk, activeTimetable.weekStyle)}
                                {isCurrent && (
                                  <span className="ml-1 font-normal text-stone-500 dark:text-stone-400">
                                    (live)
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        <button
                          type="button"
                          disabled={flippingWeek}
                          onClick={() => void handleFlipCurrentWeek(activeTimetable)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-brand-700 dark:text-gold-400 hover:underline disabled:opacity-50 py-1"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          {flippingWeek
                            ? 'Switching…'
                            : `Set this week to ${formatWeekLabel(
                                activeLiveWeek === 'A' ? 'B' : 'A',
                                activeTimetable.weekStyle
                              )}`}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    {(hiddenBreaksCount > 0 || showBreaksAndReg) && (
                      <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-stone-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={showBreaksAndReg}
                          onChange={(e) => setShowBreaksAndReg(e.target.checked)}
                          className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                        />
                        Breaks &amp; reg
                        {!showBreaksAndReg && hiddenBreaksCount > 0 && (
                          <span className="text-stone-400 tabular-nums">({hiddenBreaksCount})</span>
                        )}
                      </label>
                    )}

                    <div className="md:hidden inline-flex p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg text-[11px]">
                      <button
                        type="button"
                        onClick={() => setMobileLayout('day')}
                        className={`px-2 py-1 rounded-md font-medium ${
                          mobileLayout === 'day'
                            ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-white'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        Day
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobileLayout('week')}
                        className={`px-2 py-1 rounded-md font-medium ${
                          mobileLayout === 'week'
                            ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-white'
                            : 'text-stone-600 dark:text-stone-400'
                        }`}
                      >
                        Full week
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Collapsible Settings Drawer */}
              {settingsOpen && (
                <form
                  onSubmit={(e) => void handleSaveSettings(e)}
                  className="px-4 sm:px-5 py-4 bg-[#FAF7EE] dark:bg-[#111A2B] border-b border-[#E6DFCC] dark:border-[#283A5C] space-y-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-stone-600 dark:text-stone-300">
                      Timetable settings
                    </h3>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(false)}
                      aria-label="Close settings"
                      className="p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 rounded-lg"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="tt-edit-child"
                        className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                      >
                        Assigned child
                      </label>
                      <select
                        id="tt-edit-child"
                        value={editChildId}
                        onChange={(e) => setEditChildId(e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      >
                        {linkableProfiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="tt-edit-label"
                        className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                      >
                        Year / class label
                      </label>
                      <input
                        id="tt-edit-label"
                        type="text"
                        value={editLabel}
                        onChange={(e) => setEditLabel(e.target.value)}
                        maxLength={LIMITS.TIMETABLE_LABEL_MAX}
                        placeholder="Year or class label"
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="tt-edit-school"
                        className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                      >
                        School name
                      </label>
                      <input
                        id="tt-edit-school"
                        type="text"
                        value={editSchool}
                        onChange={(e) => setEditSchool(e.target.value)}
                        maxLength={LIMITS.TIMETABLE_SCHOOL_MAX}
                        placeholder="School name"
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <p className="text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1">
                        Timetable cycle
                      </p>
                      <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-xl text-xs">
                        <button
                          type="button"
                          onClick={() => setEditRotation('single')}
                          className={`py-1.5 rounded-lg font-medium ${
                            editRotation === 'single'
                              ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                              : 'text-stone-600 dark:text-stone-400'
                          }`}
                        >
                          1-week
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditRotation('two_week')}
                          className={`py-1.5 rounded-lg font-medium ${
                            editRotation === 'two_week'
                              ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                              : 'text-stone-600 dark:text-stone-400'
                          }`}
                        >
                          2-week
                        </button>
                      </div>
                    </div>

                    {editRotation === 'two_week' && (
                      <>
                        <div>
                          <p className="text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1">
                            Week naming
                          </p>
                          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-xl text-xs">
                            <button
                              type="button"
                              onClick={() => setEditWeekStyle('AB')}
                              className={`py-1.5 rounded-lg font-medium ${
                                editWeekStyle === 'AB'
                                  ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                                  : 'text-stone-600 dark:text-stone-400'
                              }`}
                            >
                              A / B
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditWeekStyle('12')}
                              className={`py-1.5 rounded-lg font-medium ${
                                editWeekStyle === '12'
                                  ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                                  : 'text-stone-600 dark:text-stone-400'
                              }`}
                            >
                              1 / 2
                            </button>
                          </div>
                        </div>

                        <div>
                          <p className="text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1">
                            This week is
                          </p>
                          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-xl text-xs">
                            {(['A', 'B'] as const).map((wk) => (
                              <button
                                key={wk}
                                type="button"
                                onClick={() => setEditCurrentWeek(wk)}
                                className={`py-1.5 rounded-lg font-medium ${
                                  editCurrentWeek === wk
                                    ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-white shadow-xs'
                                    : 'text-stone-600 dark:text-stone-400'
                                }`}
                              >
                                {formatWeekLabel(wk, editWeekStyle)}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-stone-700 dark:text-stone-300">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editShowOnMyDay}
                        onChange={(e) => setEditShowOnMyDay(e.target.checked)}
                        className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                      />
                      Show on My Day (school days only)
                    </label>
                    {editRotation === 'two_week' && (
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editSkipHolidays}
                          onChange={(e) => setEditSkipHolidays(e.target.checked)}
                          className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                        />
                        Pause rotation during saved school holidays
                      </label>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#E6DFCC] dark:border-[#223250] flex flex-wrap items-center justify-between gap-2">
                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline py-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete timetable
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-rose-700 dark:text-rose-300 font-medium">
                          Delete {profileMap.get(activeTimetable.childId)?.name || 'Child'}
                          &apos;s timetable?
                        </span>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => void handleDeleteActive()}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-60"
                        >
                          {deleting ? 'Deleting…' : 'Yes, delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2 py-1 rounded-lg text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                        >
                          Cancel
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(false)}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-60"
                      >
                        {savingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Save settings
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Quiet day-off notice */}
              {activeTodayOffReason && (
                <div className="px-4 sm:px-5 py-2.5 bg-amber-50/75 dark:bg-amber-950/25 border-b border-amber-200/70 dark:border-amber-900/40 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-300">
                  <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Off school today ({activeTodayOffReason.title}) · today&apos;s lessons are
                    hidden on My Day.
                  </span>
                </div>
              )}

              {/* Missing days notice when only part of Week A / Week B is populated */}
              {(() => {
                const coverage = getTimetableCoverage(
                  activeTimetable.lessons,
                  activeTimetable.rotation
                );
                const missingWeeks = coverage.filter((c) => c.missingDays.length > 0);
                if (missingWeeks.length === 0) return null;
                const summaryText = missingWeeks
                  .map((c) => {
                    const names =
                      c.missingDays.length === 5
                        ? 'Mon–Fri'
                        : c.missingDays.map((d) => formatDayName(d, true)).join(', ');
                    return activeTimetable.rotation === 'two_week'
                      ? `${formatWeekLabel(c.week, activeTimetable.weekStyle, true)} (${names})`
                      : names;
                  })
                  .join(' · ');

                return (
                  <div className="px-4 sm:px-5 py-2 bg-[#FAF7EE] dark:bg-[#111A2B]/80 border-b border-[#ECE6D6] dark:border-[#223250] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-stone-600 dark:text-stone-300">
                      <span className="font-medium text-stone-800 dark:text-stone-100">
                        Missing days:
                      </span>{' '}
                      {summaryText}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        openImport({ childId: activeTimetable.childId, mode: 'scan' })
                      }
                      className="inline-flex items-center gap-1 font-semibold text-brand-700 dark:text-gold-400 hover:underline whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Fill missing days
                    </button>
                  </div>
                );
              })()}

              {/* MOBILE LAYOUT (< md) */}
              <div className="md:hidden">
                {mobileLayout === 'day' ? (
                  <>
                    <div className="p-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                      <div className="grid grid-cols-5 gap-1">
                        {TIMETABLE_DAYS.map((d) => {
                          const colISO = displayedWeekDates[d.day - 1];
                          const isSelected = selectedDay === d.day;
                          const isToday = colISO === todayISO;
                          const count = lessonsByDay.get(d.day)?.length ?? 0;
                          return (
                            <button
                              key={d.day}
                              type="button"
                              onClick={() => setSelectedDay(d.day)}
                              className={`min-h-[52px] rounded-xl flex flex-col items-center justify-center transition-colors border ${
                                isSelected
                                  ? 'bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422] border-[#203151] dark:border-[#FFCB15]'
                                  : isToday
                                    ? 'bg-[#FAF6E9] dark:bg-[#1C2B47] text-stone-900 dark:text-stone-100 border-[#E0D6BA] dark:border-[#384E78]'
                                    : 'bg-[#FDFBF5] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300 border-[#ECE6D6] dark:border-[#223250]'
                              }`}
                            >
                              <span className="text-xs font-semibold leading-none">{d.short}</span>
                              <span
                                className={`text-[10px] tabular-nums mt-0.5 leading-none ${
                                  isSelected
                                    ? 'text-white/85 dark:text-[#0D1422]/85'
                                    : isToday
                                      ? 'font-bold text-[#203151] dark:text-[#FFCB15]'
                                      : 'text-stone-500 dark:text-stone-400'
                                }`}
                              >
                                {formatShortDate(colISO)}
                              </span>
                              <span
                                className={`text-[10px] tabular-nums mt-0.5 leading-none ${
                                  isSelected
                                    ? 'text-white/70 dark:text-[#0D1422]/70'
                                    : 'text-stone-400 dark:text-stone-500'
                                }`}
                              >
                                {count > 0 ? `${count}` : '·'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {(() => {
                        const selectedColISO = displayedWeekDates[selectedDay - 1];
                        const colOff =
                          displayedWeekDayOffMap.get(`${activeTimetable.childId}|${selectedColISO}`) ??
                          null;
                        if (colOff) {
                          return (
                            <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-2 px-1">
                              {formatWeekdayWithDate(selectedColISO)} · {colOff.kindLabel}: {colOff.title}
                            </p>
                          );
                        }
                        if (!todayWeekday && weekOffset === 0) {
                          return (
                            <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-2 px-1">
                              Weekend · showing {formatWeekdayWithDate(selectedColISO)}
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    {(() => {
                      const selectedColISO = displayedWeekDates[selectedDay - 1];
                      const selectedColOff =
                        displayedWeekDayOffMap.get(`${activeTimetable.childId}|${selectedColISO}`) ??
                        null;
                      if (selectedColOff) {
                        return (
                          <div className="px-4 py-8 text-center text-sm opacity-60 text-slate-400">
                            No lessons - {selectedColOff.title}
                          </div>
                        );
                      }
                      if ((lessonsByDay.get(selectedDay)?.length ?? 0) === 0) {
                        return (
                          <div className="px-4 py-8 text-center space-y-2.5">
                            <p className="text-sm text-stone-500 dark:text-stone-400">
                              No lessons on {formatWeekdayWithDate(selectedColISO)}
                              {activeTimetable.rotation === 'two_week'
                                ? ` (${formatWeekLabel(displayedWeek, activeTimetable.weekStyle)})`
                                : ''}
                              .
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                openAddLesson(activeTimetable, displayedWeek, selectedDay)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add lesson for {formatDayName(selectedDay)}
                            </button>
                          </div>
                        );
                      }
                      return (
                        <>
                          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                            {(lessonsByDay.get(selectedDay) ?? []).map((lsn) =>
                              renderLessonRowMobile(
                                activeTimetable,
                                lsn,
                                selectedColISO
                              )
                            )}
                          </div>
                          <div className="px-3.5 py-2.5 border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between text-xs text-stone-400 dark:text-stone-500">
                            <span>Tap a lesson to edit</span>
                            <button
                              type="button"
                              onClick={() =>
                                openAddLesson(activeTimetable, displayedWeek, selectedDay)
                              }
                              className="inline-flex items-center gap-1 font-medium text-brand-700 dark:text-gold-400 hover:underline"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add on {formatDayName(selectedDay, true)}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </>
                ) : (
                  <div className="divide-y divide-[#E6DFCC] dark:divide-[#283A5C]">
                    {TIMETABLE_DAYS.map((d) => {
                      const colISO = displayedWeekDates[d.day - 1];
                      const items = lessonsByDay.get(d.day) ?? [];
                      const isToday = colISO === todayISO;
                      const colOff =
                        displayedWeekDayOffMap.get(`${activeTimetable.childId}|${colISO}`) ?? null;
                      return (
                        <div key={d.day}>
                          <div
                            className={`px-3.5 py-2 flex items-center justify-between text-xs font-semibold tabular-nums ${
                              isToday
                                ? 'bg-[#FAF6E9] dark:bg-[#1B2A45] text-[#203151] dark:text-[#FFCB15]'
                                : 'bg-[#FDFBF5] dark:bg-[#111A2B] text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            <span className="truncate">
                              {formatWeekdayWithDate(colISO)}
                              {isToday && ' · Today'}
                              {colOff && ` · ${colOff.kindLabel}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => openAddLesson(activeTimetable, displayedWeek, d.day)}
                              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                              Add
                            </button>
                          </div>
                          {colOff ? (
                            <p className="px-3.5 py-3 text-xs opacity-60 text-slate-400">
                              No lessons - {colOff.title}
                            </p>
                          ) : items.length === 0 ? (
                            <p className="px-3.5 py-3 text-xs text-stone-400 dark:text-stone-500">
                              No lessons listed
                            </p>
                          ) : (
                            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                              {items.map((lsn) =>
                                renderLessonRowMobile(activeTimetable, lsn, colISO)
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* DESKTOP / TABLET 5-COLUMN GRID (md+) */}
              <div className="hidden md:grid md:grid-cols-5 divide-x divide-[#ECE6D6] dark:divide-[#223250]">
                {TIMETABLE_DAYS.map((d) => {
                  const colISO = displayedWeekDates[d.day - 1];
                  const items = lessonsByDay.get(d.day) ?? [];
                  const isToday = colISO === todayISO;
                  const colOff =
                    displayedWeekDayOffMap.get(`${activeTimetable.childId}|${colISO}`) ?? null;
                  return (
                    <div
                      key={d.day}
                      className={`min-w-0 flex flex-col ${
                        isToday ? 'bg-[#FAF6E9]/55 dark:bg-[#192742]/65' : ''
                      }`}
                    >
                      <div className="px-3 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-1">
                        <div className="min-w-0">
                          <p
                            className={`text-xs font-bold tabular-nums leading-tight ${
                              isToday
                                ? 'text-[#203151] dark:text-[#FFCB15]'
                                : 'text-stone-800 dark:text-stone-100'
                            }`}
                          >
                            {formatWeekdayWithDate(colISO)}
                          </p>
                          {(isToday || colOff) && (
                            <p
                              className={`text-[10px] font-semibold leading-tight mt-0.5 truncate ${
                                colOff
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : 'text-[#203151]/80 dark:text-[#FFCB15]/85 uppercase tracking-wide'
                              }`}
                            >
                              {colOff ? `${colOff.kindLabel}: ${colOff.title}` : 'Today'}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openAddLesson(activeTimetable, displayedWeek, d.day)}
                          aria-label={`Add lesson on ${formatWeekdayWithDate(colISO)}`}
                          title={`Add lesson on ${formatWeekdayWithDate(colISO)}`}
                          className="p-1 rounded-md text-stone-400 hover:text-stone-800 dark:hover:text-white hover:bg-[#ECE6D6]/70 dark:hover:bg-[#223456] transition-colors shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className={`p-2 space-y-1.5 flex-1 ${colOff ? 'opacity-60 text-slate-400' : ''}`}>
                        {colOff ? (
                          <div className="w-full py-6 px-2 text-center text-[11px] text-slate-400">
                            No lessons - {colOff.title}
                          </div>
                        ) : items.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => openAddLesson(activeTimetable, displayedWeek, d.day)}
                            className="w-full py-6 rounded-xl border border-dashed border-transparent hover:border-[#DAD1BA] dark:hover:border-[#33486E] text-[11px] text-stone-400 dark:text-stone-500 transition-colors"
                          >
                            No lessons
                          </button>
                        ) : (
                          items.map((lsn) => {
                            const timeRange = formatLessonTimeRange(lsn);
                            const isMuted = lsn.kind === 'break' || lsn.kind === 'registration';
                            const kitCue = detectPracticalKitCue(lsn.subject, lsn.kind);
                            const alreadyReminded = kitCue
                              ? hasMatchingKitReminder(
                                  activeTimetable.childId,
                                  kitCue.reminderTitle,
                                  d.short
                                )
                              : false;
                            const isAddingThis = addingKitKey === `${activeTimetable.id}-${lsn.id}`;
                            const isHighlighted = highlightedLessonId === lsn.id;

                            return (
                              <div
                                data-lesson-id={lsn.id}
                                key={lsn.id}
                                className={`group rounded-xl border p-2 transition-all duration-300 ${
                                  isHighlighted
                                    ? 'ring-2 ring-brand-500 dark:ring-gold-400 bg-brand-50/90 dark:bg-brand-950/60 shadow-md border-transparent'
                                    : isMuted
                                    ? 'bg-[#FAF7EE]/80 dark:bg-[#111A2B]/70 border-[#ECE6D6] dark:border-[#223250]'
                                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#2A3D61] hover:border-[#203151]/45 dark:hover:border-[#FFCB15]/55'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => openEditLesson(activeTimetable, lsn)}
                                  className="w-full text-left block min-w-0"
                                >
                                  {(timeRange || lsn.period) && (
                                    <p className="text-[10px] font-medium text-stone-500 dark:text-stone-400 tabular-nums truncate">
                                      {[timeRange, lsn.period].filter(Boolean).join(' · ')}
                                    </p>
                                  )}
                                  <p
                                    className={`text-xs leading-snug mt-0.5 break-words ${
                                      isMuted
                                        ? 'font-medium text-stone-600 dark:text-stone-400'
                                        : 'font-semibold text-stone-900 dark:text-stone-100'
                                    }`}
                                  >
                                    <span>{lsn.subject}</span>
                                    {lsn.room && (
                                      <span className="font-medium text-stone-600 dark:text-stone-300">
                                        {' · '}
                                        {formatRoomLabel(lsn.room, true)}
                                      </span>
                                    )}
                                  </p>
                                  {lsn.teacher && (
                                    <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 truncate">
                                      {lsn.teacher}
                                    </p>
                                  )}
                                </button>

                                {renderCateringIngredientsBox(activeTimetable, lsn, true, colISO)}

                                {kitCue && (
                                  <div className="mt-1.5 pt-1 border-t border-[#F0EADA] dark:border-[#223250] flex items-center justify-between gap-1">
                                    <span className="text-[10px] font-medium text-amber-700 dark:text-amber-400">
                                      {kitCue.label}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={alreadyReminded || isAddingThis}
                                      onClick={() =>
                                        void handleCreateKitReminder(
                                          activeTimetable,
                                          lsn,
                                          kitCue.reminderTitle
                                        )
                                      }
                                      className={`inline-flex items-center gap-0.5 text-[10px] font-medium transition-colors ${
                                        alreadyReminded
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-brand-700 dark:text-gold-400 hover:underline'
                                      }`}
                                    >
                                      {isAddingThis ? (
                                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                      ) : alreadyReminded ? (
                                        <>
                                          <Check className="w-2.5 h-2.5" />
                                          Reminded
                                        </>
                                      ) : (
                                        <>
                                          <BellPlus className="w-2.5 h-2.5" />
                                          + Remind
                                        </>
                                      )}
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeTimetable.sourceNote && (
                <div className="px-4 sm:px-5 py-2 border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B]/60 text-[11px] text-stone-500 dark:text-stone-400 flex items-center justify-between gap-2">
                  <span className="truncate">{activeTimetable.sourceNote}</span>
                  <span className="hidden md:inline shrink-0 text-stone-400">
                    Click any lesson to edit
                  </span>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* IMPORT / MULTI-SLOT REVIEW MODAL */}
      {importModal.open && (
        <ErrorBoundary
          variant="modal"
          scopeLabel="Timetable importer"
          resetKey={`${importModal.open}:${importModal.childId ?? ''}`}
          onDismiss={() => setImportModal((prev) => ({ ...prev, open: false }))}
        >
          <Suspense
            fallback={
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/30 backdrop-blur-[1px]"
                role="status"
                aria-label="Loading timetable importer"
              >
                <div className="w-9 h-9 border-4 border-brand-600 border-t-transparent rounded-full animate-spin bg-white/80 dark:bg-[#152036]/80 p-1 shadow-md" />
              </div>
            }
          >
            <TimetableImportModal
              open={importModal.open}
              initialChildId={importModal.childId}
              initialMode={importModal.mode}
              existingTimetables={timetables}
              onClose={() => setImportModal((prev) => ({ ...prev, open: false }))}
              onSaved={(savedChildId) => {
                setSelectedKey(savedChildId);
                setWeekOffset(0);
                setImportModal((prev) => ({ ...prev, open: false }));
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* SHARE TIMETABLE MODAL */}
      {shareOpen && activeTimetable && (() => {
        const prof = profileMap.get(activeTimetable.childId);
        const childName = prof?.name || 'Child';
        const activeToken =
          activeTimetable.shareToken && PATTERNS.SHARE_TOKEN.test(activeTimetable.shareToken)
            ? activeTimetable.shareToken
            : '';
        const shareUrl = activeToken ? buildTimetableShareUrl(activeToken) : '';
        const usingPublicFallbackOrigin = isUsingFallbackShareOrigin();
        const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
        const isPrintHolidayWeek =
          activeTimetable.skipHolidayWeeks &&
          displayedWeekDates.length === 5 &&
          displayedWeekDates.every((iso) =>
            Boolean(displayedWeekDayOffMap.get(`${activeTimetable.childId}|${iso}`))
          );
        const printableLessonsByDay = TIMETABLE_DAYS.map((d) => ({
          day: d,
          colISO: displayedWeekDates[d.day - 1] || todayISO,
          items: sortTimetableLessons(
            activeTimetable.lessons.filter(
              (l) =>
                (activeTimetable.rotation === 'single' ? true : l.week === displayedWeek) &&
                l.day === d.day &&
                (showBreaksAndReg || (l.kind !== 'break' && l.kind !== 'registration'))
            )
          ),
        }));
        const dayText = formatTimetableAsText({
          childName,
          label: activeTimetable.label,
          schoolName: activeTimetable.schoolName,
          rotation: activeTimetable.rotation,
          weekStyle: activeTimetable.weekStyle,
          week: displayedWeek,
          lessons: activeTimetable.lessons,
          scope: 'day',
          day: selectedDay,
          hideTeachers: draftHideTeachers,
          hideSchool: draftHideSchool,
          includeBreaks: showBreaksAndReg,
        });
        const weekText = formatTimetableAsText({
          childName,
          label: activeTimetable.label,
          schoolName: activeTimetable.schoolName,
          rotation: activeTimetable.rotation,
          weekStyle: activeTimetable.weekStyle,
          week: displayedWeek,
          lessons: activeTimetable.lessons,
          scope: 'week',
          hideTeachers: draftHideTeachers,
          hideSchool: draftHideSchool,
          includeBreaks: showBreaksAndReg,
        });

        return (
          <>
            <div
              className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[1px] pt-[var(--safe-top)] sm:p-4"
              onClick={(e) => {
                if (e.target === e.currentTarget && !shareBusy) setShareOpen(false);
              }}
            >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Share ${childName}'s timetable`}
              className="w-full sm:max-w-lg bg-[#FDFBF5] dark:bg-[#152036] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-xl overflow-hidden max-h-[calc(92dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] flex flex-col"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChildAvatar profile={prof} size="sm" />
                  <div className="min-w-0">
                    <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-50 truncate">
                      Share {childName}&apos;s timetable
                    </h3>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                      Read-only · never exposes family events, letters, or notes
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={shareBusy}
                  onClick={() => setShareOpen(false)}
                  aria-label="Close share sheet"
                  className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
                {/* Private live read-only link */}
                <div className="bg-white dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-stone-900 dark:text-stone-50 flex items-center gap-1.5">
                        <Link2 className="w-3.5 h-3.5 text-[#203151] dark:text-[#FFCB15]" />
                        Private live link
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5 leading-relaxed">
                        {activeToken
                          ? `${childName} can open this link without logging in and add it to their phone home screen. Updates automatically whenever you edit lessons or flip Week A/B.`
                          : `Create an unguessable read-only link just for ${childName}'s timetable. You can turn it off or generate a new link anytime.`}
                      </p>
                    </div>
                  </div>

                  {/* Privacy toggles */}
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs text-stone-700 dark:text-stone-300 pt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={shareBusy}
                        checked={draftHideTeachers}
                        onChange={(e) =>
                          void handleToggleSharePrivacy(activeTimetable, {
                            hideTeachers: e.target.checked,
                            hideSchool: draftHideSchool,
                          })
                        }
                        className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                      />
                      Hide teacher names
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={shareBusy}
                        checked={draftHideSchool}
                        onChange={(e) =>
                          void handleToggleSharePrivacy(activeTimetable, {
                            hideTeachers: draftHideTeachers,
                            hideSchool: e.target.checked,
                          })
                        }
                        className="rounded border-stone-300 text-[#203151] focus:ring-[#203151]"
                      />
                      Hide school name
                    </label>
                  </div>

                  {!activeToken ? (
                    <button
                      type="button"
                      disabled={shareBusy}
                      onClick={async () => {
                        setShareBusy(true);
                        try {
                          await enableTimetableShare(activeTimetable.id, {
                            hideTeachers: draftHideTeachers,
                            hideSchool: draftHideSchool,
                          });
                        } catch (err) {
                          showToast(
                            err instanceof Error
                              ? err.message
                              : 'Internet connection is required to create a timetable share link.',
                            'error'
                          );
                        } finally {
                          setShareBusy(false);
                        }
                      }}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] transition-colors disabled:opacity-60 min-h-[44px]"
                    >
                      {shareBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Link2 className="w-4 h-4" />
                      )}
                      Turn on live read-only link
                    </button>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="px-3 py-2 rounded-xl bg-[#FDFBF5] dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] text-[11px] font-mono text-stone-700 dark:text-stone-200 break-all select-all">
                        {shareUrl}
                      </div>
                      {usingPublicFallbackOrigin && (
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-snug">
                          Uses your live web address so the link opens cleanly on {childName}&apos;s phone instead of localhost.
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void copyTextToClipboard(
                              shareUrl,
                              'link',
                              `Copied ${childName}'s timetable link.`
                            )
                          }
                          className="flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] min-h-[40px]"
                        >
                          {copiedFlag === 'link' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy link
                            </>
                          )}
                        </button>

                        {canNativeShare && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.share({
                                  title: `${childName}'s school timetable`,
                                  text: `Here's ${childName}'s live school timetable:`,
                                  url: shareUrl,
                                });
                              } catch {
                                // user cancelled native share
                              }
                            }}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            Share…
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setShareOpen(false);
                            setPreviewToken(activeToken);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                      </div>

                      <div className="pt-2 border-t border-[#ECE6D6] dark:border-[#223250] flex flex-wrap items-center justify-between gap-2 text-xs">
                        {!confirmRotate ? (
                          <button
                            type="button"
                            disabled={shareBusy}
                            onClick={() => setConfirmRotate(true)}
                            className="inline-flex items-center gap-1 text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white hover:underline py-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            New link
                          </button>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="text-stone-600 dark:text-stone-300">
                              Invalidate old link?
                            </span>
                            <button
                              type="button"
                              disabled={shareBusy}
                              onClick={async () => {
                                setShareBusy(true);
                                try {
                                  await rotateTimetableShare(activeTimetable.id);
                                  setConfirmRotate(false);
                                } catch {
                                  // handled by context
                                } finally {
                                  setShareBusy(false);
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422] font-semibold"
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRotate(false)}
                              className="text-stone-500 hover:underline"
                            >
                              Cancel
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={shareBusy}
                          onClick={async () => {
                            setShareBusy(true);
                            try {
                              await revokeTimetableShare(activeTimetable.id, childName);
                            } catch {
                              // handled by context
                            } finally {
                              setShareBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 font-medium text-rose-700 dark:text-rose-400 hover:underline py-1"
                        >
                          <Link2Off className="w-3.5 h-3.5" />
                          Stop sharing
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Quick plain-text copy for WhatsApp / SMS */}
                <div className="bg-white dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                  <p className="text-xs font-bold text-stone-900 dark:text-stone-50 flex items-center gap-1.5">
                    <MessageSquareText className="w-3.5 h-3.5 text-[#203151] dark:text-[#FFCB15]" />
                    Copy as text (WhatsApp / SMS)
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Works even offline or before publishing—copies times, subjects, and rooms cleanly.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void copyTextToClipboard(
                          dayText,
                          'day',
                          `Copied ${formatDayName(selectedDay)}'s lessons.`
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                    >
                      {copiedFlag === 'day' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied {formatDayName(selectedDay, true)}
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy {todayWeekday === selectedDay ? 'today' : formatDayName(selectedDay, true)}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void copyTextToClipboard(
                          weekText,
                          'week',
                          `Copied ${childName}'s full week.`
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                    >
                      {copiedFlag === 'week' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied week
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy{' '}
                          {activeTimetable.rotation === 'two_week'
                            ? formatWeekLabel(displayedWeek, activeTimetable.weekStyle, true)
                            : 'full week'}
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Printable sheet & PNG image export */}
                <div className="bg-white dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                  <p className="text-xs font-bold text-stone-900 dark:text-stone-50 flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5 text-[#203151] dark:text-[#FFCB15]" />
                    Image &amp; print copy
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Save a sharp PNG picture for WhatsApp or phone photos, or print a clean full-week sheet.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={exportingShareImage}
                      onClick={async () => {
                        setExportingShareImage(true);
                        try {
                          const outcome = await exportTimetableAsImage(
                            {
                              childName,
                              label: activeTimetable.label,
                              schoolName: activeTimetable.schoolName,
                              rotation: activeTimetable.rotation,
                              weekStyle: activeTimetable.weekStyle,
                              week: displayedWeek,
                              weekDatesISO: displayedWeekDates,
                              weekRangeLabel: displayedWeekRangeLabel,
                              todayISO,
                              isHolidayWeek: isPrintHolidayWeek,
                              hideTeachers: draftHideTeachers,
                              hideSchool: draftHideSchool,
                              includeBreaks: showBreaksAndReg,
                              lessons: activeTimetable.lessons,
                            },
                            canNativeShare
                          );
                          showToast(
                            outcome === 'shared'
                              ? `Shared ${childName}'s timetable image.`
                              : `Saved ${childName}'s timetable image.`,
                            'success'
                          );
                        } catch {
                          showToast('Could not export timetable image. Try Print instead.', 'error');
                        } finally {
                          setExportingShareImage(false);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px] disabled:opacity-60"
                    >
                      {exportingShareImage ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Save image
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined' && typeof window.print === 'function') {
                          window.print();
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-800 dark:text-stone-100 hover:bg-[#F5F0E2] dark:hover:bg-[#1C2B47] min-h-[40px]"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print week
                    </button>
                  </div>
                </div>
              </div>

              <div className="px-4 sm:px-5 py-3 border-t border-[#ECE6D6] dark:border-[#223250] bg-white/80 dark:bg-[#111A2B]/80 flex justify-end pb-[max(0.75rem,var(--safe-bottom))] shrink-0">
                <button
                  type="button"
                  onClick={() => setShareOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-stone-700 dark:text-stone-200 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>

          {/* Dedicated print-only full week sheet */}
          <div className="hidden print:block printable-timetable bg-white text-stone-900">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-stone-900">{childName}&apos;s timetable</h2>
                <p className="text-xs text-stone-500 tabular-nums">
                  {[
                    activeTimetable.label,
                    !draftHideSchool ? activeTimetable.schoolName : '',
                    activeTimetable.rotation === 'two_week'
                      ? formatWeekLabel(displayedWeek, activeTimetable.weekStyle)
                      : 'Weekly timetable',
                    displayedWeekRangeLabel,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span className="text-xs font-bold text-[#203151]">RememberThings</span>
            </div>
            {isPrintHolidayWeek && (
              <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
                School holiday week · rotation is paused until lessons resume.
              </div>
            )}
            <div className="grid grid-cols-5 divide-x divide-stone-200">
              {printableLessonsByDay.map(({ day, colISO, items }) => (
                <div key={day.day} className="min-w-0">
                  <div className="px-2.5 py-2 border-b border-stone-200 text-xs font-bold text-stone-800 tabular-nums">
                    {formatWeekdayWithDate(colISO)}
                  </div>
                  <div className="p-2 space-y-1.5">
                    {items.length === 0 ? (
                      <p className="py-4 text-center text-[11px] text-stone-400">No lessons</p>
                    ) : (
                      items.map((lsn) => {
                        const timeRange = formatLessonTimeRange(lsn);
                        const roomLabel = formatRoomLabel(lsn.room, true);
                        const teacherText = !draftHideTeachers ? lsn.teacher : '';
                        return (
                          <div key={lsn.id} className="rounded-lg border border-stone-200 p-2">
                            {(timeRange || lsn.period) && (
                              <p className="text-[10px] text-stone-500 tabular-nums">
                                {[timeRange, lsn.period].filter(Boolean).join(' · ')}
                              </p>
                            )}
                            <p className="text-xs font-semibold text-stone-900 leading-snug">
                              {lsn.subject}
                              {roomLabel ? ` · ${roomLabel}` : ''}
                            </p>
                            {teacherText && (
                              <p className="text-[10px] text-stone-500 mt-0.5">{teacherText}</p>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          </>
        );
      })()}

      {/* FULL-SCREEN IN-APP PREVIEW OF CHILD'S READ-ONLY VIEW */}
      {previewToken && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#FDFBF5] dark:bg-[#0D1422]">
          <SharedTimetableView
            token={previewToken}
            isPreview
            onExitToApp={() => setPreviewToken(null)}
          />
        </div>
      )}

      {/* SINGLE-LESSON EDITOR MODAL */}
      {lessonEditor?.open && (() => {
        const targetTt = timetables.find((t) => t.id === lessonEditor.timetableId);
        if (!targetTt) return null;
        const childProfile = profileMap.get(targetTt.childId);
        const childName = childProfile?.name || 'Child';

        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[1px] pt-[var(--safe-top)] sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingLesson) setLessonEditor(null);
            }}
          >
            <form
              onSubmit={(e) => void handleSaveLesson(e)}
              role="dialog"
              aria-modal="true"
              aria-label={lessonEditor.isNew ? 'Add lesson' : 'Edit lesson'}
              className="w-full sm:max-w-md max-h-[calc(92dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] flex flex-col bg-[#FDFBF5] dark:bg-[#152036] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-xl overflow-hidden"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <ChildAvatar profile={childProfile} size="xs" />
                  <h3 className="font-display text-sm font-bold text-stone-900 dark:text-stone-50 truncate">
                    {lessonEditor.isNew ? `Add lesson · ${childName}` : `Edit lesson · ${childName}`}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setLessonEditor(null)}
                  aria-label="Close"
                  className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1">
                <div
                  className={`grid gap-2.5 ${
                    targetTt.rotation === 'two_week' ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {targetTt.rotation === 'two_week' && (
                    <div>
                      <label
                        htmlFor="lsn-week"
                        className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                      >
                        Week
                      </label>
                      <select
                        id="lsn-week"
                        value={lessonEditor.draft.week}
                        onChange={(e) =>
                          setLessonEditor((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  draft: {
                                    ...prev.draft,
                                    week: e.target.value as TimetableWeekCode,
                                  },
                                }
                              : null
                          )
                        }
                        className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                      >
                        <option value="A">{formatWeekLabel('A', targetTt.weekStyle)}</option>
                        <option value="B">{formatWeekLabel('B', targetTt.weekStyle)}</option>
                      </select>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="lsn-day"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Day
                    </label>
                    <select
                      id="lsn-day"
                      value={lessonEditor.draft.day}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: {
                                  ...prev.draft,
                                  day: Number(e.target.value) as TimetableDayNumber,
                                },
                              }
                            : null
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      {TIMETABLE_DAYS.map((d) => (
                        <option key={d.day} value={d.day}>
                          {d.full}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="lsn-subject"
                    className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                  >
                    Subject
                  </label>
                  <input
                    id="lsn-subject"
                    type="text"
                    required
                    autoFocus
                    value={lessonEditor.draft.subject}
                    onChange={(e) =>
                      setLessonEditor((prev) =>
                        prev ? { ...prev, draft: { ...prev.draft, subject: e.target.value } } : null
                      )
                    }
                    maxLength={LIMITS.TIMETABLE_SUBJECT_MAX}
                    placeholder="Subject name"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="lsn-start"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Start time
                    </label>
                    <input
                      id="lsn-start"
                      type="time"
                      value={lessonEditor.draft.startTime}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? { ...prev, draft: { ...prev.draft, startTime: e.target.value } }
                            : null
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs tabular-nums bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="lsn-end"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      End time
                    </label>
                    <input
                      id="lsn-end"
                      type="time"
                      value={lessonEditor.draft.endTime}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? { ...prev, draft: { ...prev.draft, endTime: e.target.value } }
                            : null
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs tabular-nums bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="lsn-room"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Room
                    </label>
                    <input
                      id="lsn-room"
                      type="text"
                      value={lessonEditor.draft.room}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev ? { ...prev, draft: { ...prev.draft, room: e.target.value } } : null
                        )
                      }
                      maxLength={LIMITS.TIMETABLE_ROOM_MAX}
                      placeholder="Room or location"
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="lsn-teacher"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Teacher
                    </label>
                    <input
                      id="lsn-teacher"
                      type="text"
                      value={lessonEditor.draft.teacher}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? { ...prev, draft: { ...prev.draft, teacher: e.target.value } }
                            : null
                        )
                      }
                      maxLength={LIMITS.TIMETABLE_TEACHER_MAX}
                      placeholder="Teacher name"
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="lsn-period"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Period label <span className="text-stone-400">(optional)</span>
                    </label>
                    <input
                      id="lsn-period"
                      type="text"
                      value={lessonEditor.draft.period}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? { ...prev, draft: { ...prev.draft, period: e.target.value } }
                            : null
                        )
                      }
                      maxLength={LIMITS.TIMETABLE_PERIOD_MAX}
                      placeholder="Period label"
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="lsn-kind"
                      className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Slot type
                    </label>
                    <select
                      id="lsn-kind"
                      value={lessonEditor.draft.kind}
                      onChange={(e) =>
                        setLessonEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                draft: {
                                  ...prev.draft,
                                  kind: e.target.value as TimetableLessonKind,
                                },
                              }
                            : null
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      {(Object.keys(LESSON_KIND_LABELS) as TimetableLessonKind[]).map((k) => (
                        <option key={k} value={k}>
                          {LESSON_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {isCateringSubject(lessonEditor.draft.subject, lessonEditor.draft.kind) && (() => {
                  const savedIngDates = getAllLessonIngredientDates(lessonEditor.draft, todayISO);
                  const modalSuggestions = getUpcomingLessonDates(lessonEditor.draft, targetTt, {
                    fromISO: todayISO,
                    events,
                    publicBankHolidays,
                    allChildIds,
                    maxDates: 6,
                  });
                  const allModalDates = Array.from(
                    new Set([...modalSuggestions, ...savedIngDates])
                  ).sort((a, b) => a.localeCompare(b));
                  const activeIngDate =
                    modalIngDate && PATTERNS.DATE.test(modalIngDate) && modalIngDate >= todayISO
                      ? modalIngDate
                      : '';
                  const activeIngResolved = activeIngDate
                    ? getLessonIngredientsForDate(lessonEditor.draft, activeIngDate, todayISO)
                    : null;

                  return (
                    <div className="p-3 rounded-xl bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-800 dark:text-stone-100">
                          <ChefHat className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                          Ingredients by date
                        </span>
                        <div className="flex items-center gap-2">
                          {savedIngDates.length > 0 && (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {savedIngDates.length} saved{' '}
                              {savedIngDates.length === 1 ? 'date' : 'dates'}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              openImportIngredientsSheet(
                                targetTt,
                                lessonEditor.draft,
                                activeIngDate || undefined
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-300/80 dark:border-emerald-800 hover:bg-emerald-100/70 transition-colors"
                          >
                            <ShoppingBag className="w-3 h-3 shrink-0" />
                            <span>Import to list</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-[11px] text-stone-500 dark:text-stone-400">
                          Select a date to add or view ingredients just for that day (or use Calendar for any day):
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {allModalDates.map((iso) => {
                            const hasSaved = Boolean(
                              getLessonIngredientsForDate(lessonEditor.draft, iso, todayISO)
                            );
                            const selected = activeIngDate === iso;
                            return (
                              <button
                                key={`m-ing-${iso}`}
                                type="button"
                                onClick={() => setModalIngDate(iso)}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border tabular-nums transition-colors ${
                                  selected
                                    ? 'bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422] border-[#203151] dark:border-[#FFCB15]'
                                    : hasSaved
                                      ? 'bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                                      : 'bg-[#FDFBF5] dark:bg-[#152036] text-stone-700 dark:text-stone-300 border-[#DAD1BA] dark:border-[#33486E]'
                                }`}
                              >
                                {hasSaved && <Check className="w-2.5 h-2.5 shrink-0" />}
                                <span>{formatShortDate(iso)}</span>
                              </button>
                            );
                          })}
                          <input
                            type="date"
                            min={todayISO}
                            value={activeIngDate}
                            aria-label="Pick calendar date for ingredients"
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val && val >= todayISO) setModalIngDate(val);
                            }}
                            className="px-1.5 py-0.5 text-[11px] tabular-nums bg-[#FDFBF5] dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-md text-stone-800 dark:text-stone-200"
                          />
                        </div>
                      </div>

                      {activeIngDate ? (
                        <>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-200 tabular-nums">
                              Needed on {formatShortDate(activeIngDate)}
                            </span>
                            {activeIngResolved && activeIngResolved.items.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLessonEditor((prev) => {
                                    if (!prev) return null;
                                    const patch = buildPerDateIngredientsPatch(
                                      prev.draft,
                                      activeIngDate,
                                      ''
                                    );
                                    return {
                                      ...prev,
                                      draft: { ...prev.draft, ...patch },
                                    };
                                  })
                                }
                                className="text-[11px] font-medium text-rose-700 dark:text-rose-400 hover:underline"
                              >
                                Clear this date
                              </button>
                            )}
                          </div>

                          <textarea
                            rows={3}
                            maxLength={LIMITS.TIMETABLE_INGREDIENTS_MAX}
                            value={activeIngResolved?.rawText || ''}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setLessonEditor((prev) => {
                                if (!prev) return null;
                                const nextMap = sanitizeIngredientsByDate(
                                  prev.draft.ingredientsByDate,
                                  todayISO
                                );
                                if (
                                  prev.draft.ingredientsEnabled === true &&
                                  Array.isArray(prev.draft.ingredientsDates) &&
                                  parseIngredientsLines(prev.draft.ingredientsText).length > 0
                                ) {
                                  const legacyText = formatIngredientsText(
                                    prev.draft.ingredientsText || ''
                                  );
                                  for (const legDate of sanitizeIngredientDates(
                                    prev.draft.ingredientsDates,
                                    todayISO
                                  )) {
                                    if (legDate !== activeIngDate && !nextMap[legDate] && legacyText) {
                                      nextMap[legDate] = legacyText;
                                    }
                                  }
                                }
                                if (nextVal.trim()) {
                                  nextMap[activeIngDate] = nextVal.slice(
                                    0,
                                    LIMITS.TIMETABLE_INGREDIENTS_MAX
                                  );
                                } else {
                                  delete nextMap[activeIngDate];
                                }
                                return {
                                  ...prev,
                                  draft: {
                                    ...prev.draft,
                                    ingredientsEnabled: false,
                                    ingredientsText: '',
                                    ingredientsDates: [],
                                    ingredientsByDate: nextMap,
                                  },
                                };
                              });
                            }}
                            placeholder="Enter one ingredient per line"
                            aria-label={`Ingredients for ${formatShortDate(activeIngDate)}`}
                            className="w-full px-2.5 py-2 text-xs bg-[#FFFDF8] dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 resize-y"
                          />

                          <div className="flex items-center justify-between gap-2">
                            <input
                              id="lsn-modal-ing-ocr"
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) {
                                  void handleScanIngredientsFile(f, {
                                    mode: 'modal',
                                    targetDateISO: activeIngDate,
                                  });
                                }
                              }}
                            />
                            <label
                              htmlFor="lsn-modal-ing-ocr"
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2B47] cursor-pointer ${
                                ocrIngredientsKey === '__modal__'
                                  ? 'opacity-60 pointer-events-none'
                                  : ''
                              }`}
                            >
                              {ocrIngredientsKey === '__modal__' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {ocrIngredientsKey === '__modal__'
                                  ? ocrProgressText || 'Reading…'
                                  : 'Import screenshot'}
                              </span>
                            </label>
                            <span className="text-[10px] text-stone-400">Free offline OCR</span>
                          </div>
                        </>
                      ) : (
                        <p className="text-[11px] text-stone-500 dark:text-stone-400 py-1">
                          Tap a date above (or choose one with the calendar picker) to enter ingredients just for that date.
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="px-4 sm:px-5 py-3 border-t border-[#ECE6D6] dark:border-[#223250] bg-white/80 dark:bg-[#111A2B]/80 flex items-center justify-between gap-2 pb-[max(0.75rem,var(--safe-bottom))] shrink-0">
                {!lessonEditor.isNew ? (
                  <button
                    type="button"
                    disabled={savingLesson}
                    onClick={() => void handleDeleteLesson()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 dark:text-rose-400 hover:underline py-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingLesson}
                    onClick={() => setLessonEditor(null)}
                    className="px-3 py-2 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLesson}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-60"
                  >
                    {savingLesson && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save lesson
                  </button>
                </div>
              </div>
            </form>
          </div>
        );
      })()}

      {/* IMPORT INGREDIENTS TO CINNANONE SHOPPING LIST & MY DAY MODAL */}
      {importSheet?.open && (() => {
        const childProfile = profileMap.get(importSheet.timetable.childId);
        const childName = childProfile?.name || 'Child';
        const upcomingDates = getUpcomingLessonDates(importSheet.lesson, importSheet.timetable, {
          fromISO: todayISO,
          events,
          publicBankHolidays,
          allChildIds,
          maxDates: 6,
        });
        const allCandidateDates = Array.from(
          new Set([importSheet.dateISO, ...upcomingDates])
        ).filter((d) => d >= todayISO).sort((a, b) => a.localeCompare(b));

        const checkedCount = importSheet.items.filter((i) => i.checked && i.text.trim()).length;
        const totalItemsCount = importSheet.items.length;
        const allChecked = totalItemsCount > 0 && checkedCount === totalItemsCount;

        return (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs pt-[var(--safe-top)] p-0 sm:p-4 animate-in fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget && !importSheet.isSubmitting) setImportSheet(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Import ingredients to shopping list"
              className="w-full sm:max-w-lg bg-[#FDFBF7] dark:bg-[#0D1422] border-t sm:border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[calc(94dvh-var(--safe-top))] sm:max-h-[calc(90dvh-var(--safe-top)-var(--safe-bottom))] overflow-hidden"
            >
              {/* Header */}
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-white dark:bg-[#111A2B] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChildAvatar profile={childProfile} size="sm" />
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-bold text-stone-900 dark:text-stone-50 truncate flex items-center gap-1.5">
                      <ShoppingBag className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Import ingredients to shopping list</span>
                    </h3>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {childName} · {importSheet.lesson.subject}
                      {importSheet.lesson.room ? ` · ${formatRoomLabel(importSheet.lesson.room)}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importSheet.isSubmitting}
                  onClick={() => setImportSheet(null)}
                  aria-label="Close"
                  className="p-1.5 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
                {/* 1. Date Selector */}
                <div className="p-3 rounded-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] space-y-2">
                  <label className="block text-xs font-semibold text-stone-800 dark:text-stone-200">
                    Lesson date
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {allCandidateDates.map((iso) => {
                      const isSelected = importSheet.dateISO === iso;
                      return (
                        <button
                          key={`ing-date-${iso}`}
                          type="button"
                          onClick={() => handleImportSheetDateChange(iso)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium tabular-nums transition-colors ${
                            isSelected
                              ? 'bg-[#203151] dark:bg-[#FFCB15] text-white dark:text-[#0D1422]'
                              : 'bg-[#F4EFE0] dark:bg-[#1C2B47] text-stone-700 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#223456]'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 shrink-0" />}
                          <span>{formatShortDate(iso)}</span>
                        </button>
                      );
                    })}
                    <input
                      type="date"
                      min={todayISO}
                      value={importSheet.dateISO}
                      aria-label="Pick lesson date"
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val && val >= todayISO) handleImportSheetDateChange(val);
                      }}
                      className="px-2 py-1 text-xs tabular-nums bg-white dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-200"
                    />
                  </div>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    Items will be tagged with <span className="font-semibold text-stone-700 dark:text-stone-300">{childName}</span> and <span className="font-semibold text-stone-700 dark:text-stone-300">{importSheet.lesson.subject} · {formatWeekdayWithDate(importSheet.dateISO)}</span>.
                  </p>
                </div>

                {/* 2. Paste / OCR Input */}
                <div className="p-3 rounded-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      Paste or scan from school message
                    </span>
                    {totalItemsCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setImportSheet((prev) =>
                            prev ? { ...prev, showPastedInput: !prev.showPastedInput } : null
                          )
                        }
                        className="text-[11px] font-medium text-brand-700 dark:text-gold-400 hover:underline"
                      >
                        {importSheet.showPastedInput ? 'Hide text box' : 'Edit / re-paste text'}
                      </button>
                    )}
                  </div>

                  {importSheet.showPastedInput && (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={importSheet.pastedText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setImportSheet((prev) => (prev ? { ...prev, pastedText: val } : null));
                        }}
                        placeholder="Paste ingredient list from school email, letter, or app (splits on lines, commas, or bullets)..."
                        aria-label="Pasted school ingredient text"
                        className="w-full px-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            id="import-sheet-ocr"
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void handleScanImportSheetFile(f);
                            }}
                          />
                          <label
                            htmlFor="import-sheet-ocr"
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2B47] cursor-pointer ${
                              importSheet.ocrScanning ? 'opacity-60 pointer-events-none' : ''
                            }`}
                          >
                            {importSheet.ocrScanning ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            <span>{importSheet.ocrScanning ? importSheet.ocrProgress || 'Reading…' : 'Scan screenshot'}</span>
                          </label>
                        </div>

                        <button
                          type="button"
                          disabled={!importSheet.pastedText.trim()}
                          onClick={handleSplitPastedText}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Split into items</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Checkable Rows List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-stone-800 dark:text-stone-200">
                      Ingredients to buy ({checkedCount} of {totalItemsCount} selected)
                    </span>
                    {totalItemsCount > 0 && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setImportSheet((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    items: prev.items.map((i) => ({ ...i, checked: !allChecked })),
                                  }
                                : null
                            );
                          }}
                          className="text-[11px] font-medium text-brand-700 dark:text-gold-400 hover:underline"
                        >
                          {allChecked ? 'Untick all' : 'Select all'}
                        </button>
                      </div>
                    )}
                  </div>

                  {totalItemsCount === 0 ? (
                    <div className="p-4 text-center rounded-xl bg-white dark:bg-[#152036] border border-dashed border-[#DAD1BA] dark:border-[#33486E] text-xs text-stone-500 dark:text-stone-400">
                      Paste a list above or type items below to populate the checklist.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                      {importSheet.items.map((item) => (
                        <div
                          key={item.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border transition-colors ${
                            item.checked
                              ? 'bg-white dark:bg-[#152036] border-[#DAD1BA] dark:border-[#33486E]'
                              : 'bg-stone-50/60 dark:bg-[#111A2B]/60 border-stone-200 dark:border-stone-800 opacity-60'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setImportSheet((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((i) =>
                                        i.id === item.id ? { ...i, checked } : i
                                      ),
                                    }
                                  : null
                              );
                            }}
                            className="w-4 h-4 rounded text-brand-700 focus:ring-brand-500 cursor-pointer"
                          />
                          <input
                            type="text"
                            value={item.text}
                            maxLength={LIMITS.FAMILY_LIST_ITEM_MAX}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              setImportSheet((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.map((i) =>
                                        i.id === item.id ? { ...i, text: nextText } : i
                                      ),
                                    }
                                  : null
                              );
                            }}
                            placeholder="Ingredient item"
                            className="flex-1 min-w-0 text-xs bg-transparent border-0 p-0 text-stone-900 dark:text-stone-100 focus:ring-0"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setImportSheet((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      items: prev.items.filter((i) => i.id !== item.id),
                                    }
                                  : null
                              );
                            }}
                            title="Delete item"
                            className="p-1 rounded text-stone-400 hover:text-rose-600 dark:hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add single item row */}
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={importSheet.newItemText}
                      maxLength={LIMITS.FAMILY_LIST_ITEM_MAX}
                      placeholder="+ Add extra ingredient..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setImportSheet((prev) => (prev ? { ...prev, newItemText: val } : null));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const val = importSheet.newItemText.trim();
                          if (!val) return;
                          setImportSheet((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  items: [
                                    ...prev.items,
                                    { id: makeSafeId('ing'), text: val, checked: true },
                                  ],
                                  newItemText: '',
                                }
                              : null
                          );
                        }
                      }}
                      className="flex-1 px-3 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                    <button
                      type="button"
                      disabled={!importSheet.newItemText.trim()}
                      onClick={() => {
                        const val = importSheet.newItemText.trim();
                        if (!val) return;
                        setImportSheet((prev) =>
                          prev
                            ? {
                                ...prev,
                                items: [
                                  ...prev.items,
                                  { id: makeSafeId('ing'), text: val, checked: true },
                                ],
                                newItemText: '',
                              }
                            : null
                        );
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-stone-200 dark:bg-[#1E2E4D] text-stone-800 dark:text-stone-200 hover:bg-stone-300 disabled:opacity-50"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="px-4 sm:px-5 py-3 border-t border-[#ECE6D6] dark:border-[#223250] bg-white/90 dark:bg-[#111A2B]/90 flex items-center justify-between gap-2 pb-[max(0.75rem,var(--safe-bottom))] shrink-0">
                <button
                  type="button"
                  disabled={importSheet.isSubmitting}
                  onClick={() => setImportSheet(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#1E2E4D]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importSheet.isSubmitting || checkedCount === 0}
                  onClick={() => void handleSubmitImportSheet()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#203151] hover:bg-[#16233B] text-white dark:bg-[#FFCB15] dark:hover:bg-[#f0be0a] dark:text-[#0D1422] disabled:opacity-50 transition-colors shadow-xs"
                >
                  {importSheet.isSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShoppingBag className="w-3.5 h-3.5" />
                  )}
                  <span>
                    Send {checkedCount} {checkedCount === 1 ? 'item' : 'items'} to Shopping List
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
