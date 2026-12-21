import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { AuthGate } from './components/AuthGate';
const BirthdaysView = lazy(() => import('./components/BirthdaysView').then(m => ({ default: m.BirthdaysView })));
import { CalendarHomeView } from './components/CalendarHomeView';
import { DayPlannerView } from './components/DayPlannerView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventModal } from './components/EventModal';
const FamilySettingsView = lazy(() => import('./components/FamilySettingsView').then(m => ({ default: m.FamilySettingsView })));
const GoogleCalendarModal = lazy(() => import('./components/GoogleCalendarModal').then(m => ({ default: m.GoogleCalendarModal })));
const HospitalView = lazy(() => import('./components/HospitalView').then(m => ({ default: m.HospitalView })));
const KitchenDisplayView = lazy(() => import('./components/KitchenDisplayView').then(m => ({ default: m.KitchenDisplayView })));
import { LetterDetailView } from './components/LetterDetailView';
const LetterScannerModal = lazy(() => import('./components/LetterScannerModal').then(m => ({ default: m.LetterScannerModal })));
import { NotesView } from './components/NotesView';
import { CachedModeBanner, OfflineIndicator, PWAInstallBanner } from './components/PWAInstallControls';
import { QuickReminderModal } from './components/QuickReminderModal';
const SchoolView = lazy(() => import('./components/SchoolView').then(m => ({ default: m.SchoolView })));
import { SharedTimetableView } from './components/SharedTimetableView';
import { TopNav } from './components/TopNav';
const WorkRotaImportModal = lazy(() => import('./components/WorkRotaImportModal').then(m => ({ default: m.WorkRotaImportModal })));
const WorkView = lazy(() => import('./components/WorkView').then(m => ({ default: m.WorkView })));
import { useBackNavigation } from './hooks/useBackNavigation';
import { FamilyProvider, useFamily, useToasts } from './context/FamilyContext';
import { registerNativeBackButton } from './lib/nativePlatform';
import { subscribeNotificationTap, type NotificationTapPayload } from './lib/notifications';
import {
  AUTO_DISPLAY_STORAGE_KEY,
  type AppointmentLetter,
  type AppView,
  type EventCategory,
  type FamilyEvent,
  type ReminderTopic,
} from './types';

type ModalKind = 'none' | 'more' | 'event' | 'reminder' | 'scanner' | 'gcal' | 'work-rota';

interface NavHistoryState {
  app: 'rememberthings';
  view: AppView;
  modal: ModalKind;
  depth: number;
  letterId?: string;
  returnView?: AppView;
}

const VALID_VIEWS = new Set<AppView>([
  'planner',
  'calendar',
  'work',
  'hospital',
  'letter',
  'school',
  'birthdays',
  'notes',
  'settings',
]);

const VIEW_LABELS: Record<AppView, string> = {
  planner: 'My Day',
  calendar: 'Calendar',
  work: 'Work',
  hospital: 'Hospital',
  letter: 'Letter',
  school: 'School',
  birthdays: 'Birthdays',
  notes: 'Reminders',
  settings: 'Settings',
};

function normaliseView(raw: string): AppView | null {
  if (raw === 'holidays') return 'school';
  return VALID_VIEWS.has(raw as AppView) ? (raw as AppView) : null;
}

function isNavHistoryState(value: unknown): value is NavHistoryState {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<NavHistoryState> & { view?: string };
  return v.app === 'rememberthings' && typeof v.view === 'string' && normaliseView(v.view) !== null;
}

function safeReplaceHistory(state: NavHistoryState): void {
  try {
    window.history.replaceState(state, '');
  } catch {
    // ignore history restrictions in embedded frames
  }
}

function safePushHistory(state: NavHistoryState): void {
  try {
    window.history.pushState(state, '');
  } catch {
    // ignore history restrictions in embedded frames
  }
}

function ToastTray() {
  const { toasts, dismissToast } = useToasts();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+var(--safe-bottom))] md:bottom-[calc(1.25rem+var(--safe-bottom))] right-4 sm:right-6 z-50 flex flex-col gap-2 max-w-[calc(100vw-2rem)] sm:max-w-sm no-print"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`px-4 py-2.5 rounded-xl text-sm shadow-lg border flex items-center justify-between gap-2 ${
            t.tone === 'error'
              ? 'bg-rose-900 text-rose-50 border-rose-800'
              : t.tone === 'success'
                ? 'bg-brand-900 text-brand-50 border-brand-800'
                : 'bg-stone-900 text-stone-50 border-stone-800 dark:bg-stone-100 dark:text-stone-900 dark:border-stone-200'
          }`}
        >
          <span>{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
            className="-mr-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg opacity-75 hover:opacity-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

function WorkspaceShell() {
  const { user, authReady, household, householdLoading, dataLoading, events } = useFamily();

  const [activeView, setActiveView] = useState<AppView>('planner');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [kitchenDisplayOpen, setKitchenDisplayOpen] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const mode = params.get('mode');
      if (mode === 'display') return true;
      if (mode === 'standard') return false;
      return localStorage.getItem(AUTO_DISPLAY_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Event add/edit drawer state
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<FamilyEvent | null>(null);
  const [defaultEventDate, setDefaultEventDate] = useState<string | undefined>(undefined);
  const [defaultEventCategory, setDefaultEventCategory] = useState<EventCategory | undefined>(
    undefined
  );

  // Letter scanner modal state
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerAttachEvent, setScannerAttachEvent] = useState<FamilyEvent | null>(null);
  const [scannerMode, setScannerMode] = useState<'appointment' | 'archive'>('appointment');

  // Dedicated full-page letter screen state
  const [viewingLetterId, setViewingLetterId] = useState<string | null>(null);
  const [viewingInitialLetter, setViewingInitialLetter] = useState<AppointmentLetter | null>(null);
  const [letterReturnView, setLetterReturnView] = useState<AppView>('hospital');

  // Google Calendar sync modal state
  const [gcalModalOpen, setGcalModalOpen] = useState(false);
  const [gcalInitialEvent, setGcalInitialEvent] = useState<FamilyEvent | null>(null);

  // Quick reminder modal state
  const [quickReminderOpen, setQuickReminderOpen] = useState(false);
  const [defaultReminderDate, setDefaultReminderDate] = useState<string>('');
  const [defaultReminderTopic, setDefaultReminderTopic] = useState<ReminderTopic>('other');

  // Work rota import modal state
  const [workRotaOpen, setWorkRotaOpen] = useState(false);
  const [workRotaProfileId, setWorkRotaProfileId] = useState<string | undefined>(undefined);
  const [plannerFocusRequest, setPlannerFocusRequest] = useState<{
    dateISO: string;
    nonce: number;
  } | null>(null);
  const [calendarFocusRequest, setCalendarFocusRequest] = useState<{
    dateISO?: string;
    eventId?: string;
    nonce: number;
  } | null>(null);
  const [schoolFocusRequest, setSchoolFocusRequest] = useState<{
    dateISO?: string;
    childId?: string;
    lessonId?: string;
    nonce: number;
  } | null>(null);
  const [workFocusRequest, setWorkFocusRequest] = useState<{
    dateISO?: string;
    memberId?: string;
    eventId?: string;
    nonce: number;
  } | null>(null);
  const [hospitalFocusRequest, setHospitalFocusRequest] = useState<{
    dateISO?: string;
    memberId?: string;
    eventId?: string;
    nonce: number;
  } | null>(null);
  const pendingNotificationTapRef = useRef<NotificationTapPayload | null>(null);

  // System back-button coordination via guarded browser history state
  const historyDepthRef = useRef(0);
  const activeModalRef = useRef<ModalKind>('none');
  const activeViewRef = useRef<AppView>('planner');
  const viewingLetterIdRef = useRef<string | null>(null);
  const letterReturnViewRef = useRef<AppView>('hospital');
  const kitchenDisplayOpenRef = useRef(kitchenDisplayOpen);

  useEffect(() => {
    kitchenDisplayOpenRef.current = kitchenDisplayOpen;
  }, [kitchenDisplayOpen]);

  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  useEffect(() => {
    viewingLetterIdRef.current = viewingLetterId;
  }, [viewingLetterId]);

  useEffect(() => {
    letterReturnViewRef.current = letterReturnView;
  }, [letterReturnView]);

  const closeAllModalsLocal = useCallback(() => {
    setMobileMoreOpen(false);
    setEventModalOpen(false);
    setQuickReminderOpen(false);
    setScannerOpen(false);
    setScannerAttachEvent(null);
    setGcalModalOpen(false);
    setGcalInitialEvent(null);
    setWorkRotaOpen(false);
    setWorkRotaProfileId(undefined);
    activeModalRef.current = 'none';
  }, []);

  useEffect(() => {
    const current = window.history.state;
    if (isNavHistoryState(current)) {
      const resolvedView = normaliseView(current.view) || 'planner';
      const safeView = resolvedView === 'letter' && !current.letterId ? 'hospital' : resolvedView;
      historyDepthRef.current = current.depth || 0;
      setActiveView(safeView);
      activeViewRef.current = safeView;
      if (safeView === 'letter' && current.letterId) {
        setViewingLetterId(current.letterId);
        viewingLetterIdRef.current = current.letterId;
        const ret = current.returnView ? normaliseView(current.returnView) || 'hospital' : 'hospital';
        setLetterReturnView(ret === 'letter' ? 'hospital' : ret);
        letterReturnViewRef.current = ret === 'letter' ? 'hospital' : ret;
      }
      if (current.modal !== 'none' || safeView !== current.view) {
        safeReplaceHistory({
          app: 'rememberthings',
          view: safeView,
          modal: 'none',
          depth: historyDepthRef.current,
          ...(safeView === 'letter' && current.letterId
            ? { letterId: current.letterId, returnView: letterReturnViewRef.current }
            : {}),
        });
      }
    } else {
      historyDepthRef.current = 0;
      safeReplaceHistory({
        app: 'rememberthings',
        view: 'planner',
        modal: 'none',
        depth: 0,
      });
    }

    const onPopState = (e: PopStateEvent) => {
      const next = e.state;
      if (isNavHistoryState(next)) {
        const resolvedView = normaliseView(next.view) || 'planner';
        const safeView = resolvedView === 'letter' && !next.letterId ? 'hospital' : resolvedView;
        historyDepthRef.current = next.depth ?? 0;
        setActiveView(safeView);
        activeViewRef.current = safeView;

        if (safeView === 'letter' && next.letterId) {
          setViewingLetterId(next.letterId);
          viewingLetterIdRef.current = next.letterId;
          const ret = next.returnView ? normaliseView(next.returnView) || 'hospital' : 'hospital';
          const cleanRet = ret === 'letter' ? 'hospital' : ret;
          setLetterReturnView(cleanRet);
          letterReturnViewRef.current = cleanRet;
        } else {
          setViewingLetterId(null);
          setViewingInitialLetter(null);
          viewingLetterIdRef.current = null;
        }

        if (next.modal === 'none') {
          closeAllModalsLocal();
        } else if (next.modal === 'more') {
          closeAllModalsLocal();
          setMobileMoreOpen(true);
          activeModalRef.current = 'more';
        } else {
          closeAllModalsLocal();
          safeReplaceHistory({
            app: 'rememberthings',
            view: safeView,
            modal: 'none',
            depth: historyDepthRef.current,
            ...(safeView === 'letter' && next.letterId
              ? { letterId: next.letterId, returnView: letterReturnViewRef.current }
              : {}),
          });
        }
      } else {
        if (activeModalRef.current !== 'none') {
          closeAllModalsLocal();
        } else if (activeViewRef.current === 'letter') {
          const fallback = letterReturnViewRef.current === 'letter' ? 'hospital' : letterReturnViewRef.current;
          setActiveView(fallback);
          activeViewRef.current = fallback;
          setViewingLetterId(null);
          setViewingInitialLetter(null);
          viewingLetterIdRef.current = null;
        } else if (activeViewRef.current !== 'planner') {
          setActiveView('planner');
          activeViewRef.current = 'planner';
        }
        historyDepthRef.current = 0;
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [closeAllModalsLocal]);

  const navigateToView = useCallback(
    (
      nextView: AppView,
      focus?: {
        dateISO?: string;
        memberId?: string;
        childId?: string;
        lessonId?: string;
        eventId?: string;
      }
    ) => {
      if (focus) {
        const nonce = Date.now();
        if (nextView === 'calendar') {
          setCalendarFocusRequest({
            dateISO: focus.dateISO,
            eventId: focus.eventId,
            nonce,
          });
        } else if (nextView === 'school') {
          setSchoolFocusRequest({
            dateISO: focus.dateISO,
            childId: focus.childId,
            lessonId: focus.lessonId,
            nonce,
          });
        } else if (nextView === 'work') {
          setWorkFocusRequest({
            dateISO: focus.dateISO,
            memberId: focus.memberId,
            eventId: focus.eventId,
            nonce,
          });
        } else if (nextView === 'hospital') {
          setHospitalFocusRequest({
            dateISO: focus.dateISO,
            memberId: focus.memberId,
            eventId: focus.eventId,
            nonce,
          });
        } else if (nextView === 'planner') {
          if (focus.dateISO) {
            setPlannerFocusRequest({ dateISO: focus.dateISO, nonce });
          }
        }
      }

      const hadModal = activeModalRef.current !== 'none';
      if (nextView !== 'letter') {
        setViewingLetterId(null);
        setViewingInitialLetter(null);
        viewingLetterIdRef.current = null;
      }

      if (hadModal) {
        closeAllModalsLocal();
        if (nextView === activeViewRef.current) {
          if (historyDepthRef.current > 0) {
            try {
              window.history.back();
              return;
            } catch {
              // fallback below
            }
          }
          safeReplaceHistory({
            app: 'rememberthings',
            view: nextView,
            modal: 'none',
            depth: historyDepthRef.current,
          });
          return;
        }
        setActiveView(nextView);
        activeViewRef.current = nextView;
        safeReplaceHistory({
          app: 'rememberthings',
          view: nextView,
          modal: 'none',
          depth: historyDepthRef.current,
        });
        window.scrollTo({ top: 0 });
        return;
      }

      if (nextView === activeViewRef.current) return;
      const nextDepth = historyDepthRef.current + 1;
      historyDepthRef.current = nextDepth;
      setActiveView(nextView);
      activeViewRef.current = nextView;
      safePushHistory({
        app: 'rememberthings',
        view: nextView,
        modal: 'none',
        depth: nextDepth,
      });
      window.scrollTo({ top: 0 });
    },
    [closeAllModalsLocal]
  );

  const buildCurrentLetterFields = () =>
    activeViewRef.current === 'letter' && viewingLetterIdRef.current
      ? { letterId: viewingLetterIdRef.current, returnView: letterReturnViewRef.current }
      : {};

  const pushOrReplaceModal = useCallback((kind: ModalKind, _hadModal?: boolean) => {
    activeModalRef.current = kind;
  }, []);

  const dismissModalWithHistory = useCallback(() => {
    closeAllModalsLocal();
  }, [closeAllModalsLocal]);

  useBackNavigation({ isOpen: eventModalOpen, onClose: closeAllModalsLocal, modalKey: 'event' });
  useBackNavigation({ isOpen: quickReminderOpen, onClose: closeAllModalsLocal, modalKey: 'reminder' });
  useBackNavigation({ isOpen: scannerOpen, onClose: closeAllModalsLocal, modalKey: 'scanner' });
  useBackNavigation({ isOpen: workRotaOpen, onClose: closeAllModalsLocal, modalKey: 'work-rota' });
  useBackNavigation({ isOpen: gcalModalOpen, onClose: closeAllModalsLocal, modalKey: 'gcal' });
  useBackNavigation({ isOpen: mobileMoreOpen, onClose: () => setMobileMoreOpen(false), modalKey: 'more' });

  const handleSetMobileMoreOpen = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        closeAllModalsLocal();
        setMobileMoreOpen(true);
        activeModalRef.current = 'more';
      } else {
        setMobileMoreOpen(false);
        activeModalRef.current = 'none';
      }
    },
    [closeAllModalsLocal]
  );

  const openLetterScreen = useCallback(
    (letterId: string, initialLetter: AppointmentLetter | null = null) => {
      const hadModal = activeModalRef.current !== 'none';
      closeAllModalsLocal();

      const originView: AppView =
        activeViewRef.current === 'letter' ? letterReturnViewRef.current : activeViewRef.current;
      const safeOrigin: AppView = originView === 'letter' ? 'hospital' : originView;

      setLetterReturnView(safeOrigin);
      letterReturnViewRef.current = safeOrigin;
      setViewingInitialLetter(initialLetter);
      setViewingLetterId(letterId);
      viewingLetterIdRef.current = letterId;
      setActiveView('letter');
      activeViewRef.current = 'letter';

      if (hadModal) {
        safeReplaceHistory({
          app: 'rememberthings',
          view: 'letter',
          modal: 'none',
          depth: historyDepthRef.current,
          letterId,
          returnView: safeOrigin,
        });
      } else {
        const nextDepth = historyDepthRef.current + 1;
        historyDepthRef.current = nextDepth;
        safePushHistory({
          app: 'rememberthings',
          view: 'letter',
          modal: 'none',
          depth: nextDepth,
          letterId,
          returnView: safeOrigin,
        });
      }
      window.scrollTo({ top: 0 });
    },
    [closeAllModalsLocal]
  );

  const selectLetterInPlace = useCallback((letter: AppointmentLetter) => {
    setViewingInitialLetter(letter);
    setViewingLetterId(letter.id);
    viewingLetterIdRef.current = letter.id;
    safeReplaceHistory({
      app: 'rememberthings',
      view: 'letter',
      modal: 'none',
      depth: historyDepthRef.current,
      letterId: letter.id,
      returnView: letterReturnViewRef.current,
    });
    window.scrollTo({ top: 0 });
  }, []);

  const exitLetterScreen = useCallback(() => {
    const target =
      letterReturnViewRef.current === 'letter' ? 'hospital' : letterReturnViewRef.current;
    if (historyDepthRef.current > 0) {
      try {
        window.history.back();
        return;
      } catch {
        // fallback below
      }
    }
    setViewingLetterId(null);
    setViewingInitialLetter(null);
    viewingLetterIdRef.current = null;
    setActiveView(target);
    activeViewRef.current = target;
    safeReplaceHistory({
      app: 'rememberthings',
      view: target,
      modal: 'none',
      depth: historyDepthRef.current,
    });
  }, []);

  const syncDisplayQueryParam = (open: boolean) => {
    try {
      const url = new URL(window.location.href);
      if (open) {
        url.searchParams.set('mode', 'display');
      } else {
        url.searchParams.delete('mode');
        url.searchParams.delete('preset');
      }
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // ignore URL update restrictions in embedded frames
    }
  };

  const applyNotificationTap = useCallback(
    (payload: NotificationTapPayload) => {
      if (kitchenDisplayOpenRef.current) {
        setKitchenDisplayOpen(false);
      }
      if (payload.view === 'letter' && payload.letterId) {
        openLetterScreen(payload.letterId, null);
        return;
      }
      const targetView = normaliseView(payload.view) || 'planner';
      navigateToView(targetView === 'letter' ? 'hospital' : targetView);
      if (payload.dateISO && (targetView === 'planner' || targetView === 'letter')) {
        setPlannerFocusRequest({ dateISO: payload.dateISO, nonce: Date.now() });
      }
    },
    [navigateToView, openLetterScreen]
  );

  useEffect(() => {
    return subscribeNotificationTap((payload) => {
      if (!authReady || !user || householdLoading || !household) {
        pendingNotificationTapRef.current = payload;
        return;
      }
      applyNotificationTap(payload);
    });
  }, [authReady, user, householdLoading, household, applyNotificationTap]);

  useEffect(() => {
    if (!authReady || !user || householdLoading || !household) return;
    if (pendingNotificationTapRef.current) {
      const pending = pendingNotificationTapRef.current;
      pendingNotificationTapRef.current = null;
      applyNotificationTap(pending);
    }
  }, [authReady, user, householdLoading, household, applyNotificationTap]);

  useEffect(() => {
    return registerNativeBackButton(() => {
      if (kitchenDisplayOpenRef.current) {
        setKitchenDisplayOpen(false);
        return true;
      }
      if (activeModalRef.current !== 'none') {
        closeAllModalsLocal();
        return true;
      }
      if (activeViewRef.current === 'letter') {
        exitLetterScreen();
        return true;
      }
      if (activeViewRef.current !== 'planner') {
        navigateToView('planner');
        return true;
      }
      return false;
    });
  }, [closeAllModalsLocal, exitLetterScreen, navigateToView]);

  if (!authReady || !user || householdLoading || !household) {
    return <AuthGate />;
  }

  const openAddEvent = (opts?: { date?: string; category?: EventCategory }) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    setEditingEvent(null);
    setDefaultEventDate(opts?.date);
    setDefaultEventCategory(opts?.category);
    setEventModalOpen(true);
    pushOrReplaceModal('event', hadModal);
  };

  const openEditEvent = (event: FamilyEvent) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    setEditingEvent(event);
    setDefaultEventDate(undefined);
    setDefaultEventCategory(undefined);
    setEventModalOpen(true);
    pushOrReplaceModal('event', hadModal);
  };

  const openScanner = (
    opts: FamilyEvent | null | { attachEvent?: FamilyEvent | null; mode?: 'appointment' | 'archive' } = null
  ) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    if (opts && 'mode' in opts && opts.mode) {
      setScannerAttachEvent(opts.attachEvent ?? null);
      setScannerMode(opts.attachEvent ? 'appointment' : opts.mode);
    } else if (opts && 'attachEvent' in opts) {
      setScannerAttachEvent(opts.attachEvent ?? null);
      setScannerMode('appointment');
    } else {
      setScannerAttachEvent((opts as FamilyEvent | null) ?? null);
      setScannerMode('appointment');
    }
    setScannerOpen(true);
    pushOrReplaceModal('scanner', hadModal);
  };

  const openGoogleCalendar = (initialEvent: FamilyEvent | null = null) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    setGcalInitialEvent(initialEvent);
    setGcalModalOpen(true);
    pushOrReplaceModal('gcal', hadModal);
  };

  const openWorkRota = (profileId?: string) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    setWorkRotaProfileId(profileId);
    setWorkRotaOpen(true);
    pushOrReplaceModal('work-rota', hadModal);
  };

  const openAddReminder = (opts?: { date?: string; topic?: ReminderTopic }) => {
    const hadModal = activeModalRef.current !== 'none';
    closeAllModalsLocal();
    const inferredTopic: ReminderTopic =
      opts?.topic ??
      (activeView === 'school'
        ? 'school'
        : activeView === 'hospital' || activeView === 'letter'
          ? 'health'
          : 'other');
    setDefaultReminderDate(opts?.date ?? '');
    setDefaultReminderTopic(inferredTopic);
    setQuickReminderOpen(true);
    pushOrReplaceModal('reminder', hadModal);
  };

  const openKitchenDisplay = () => {
    closeAllModalsLocal();
    setKitchenDisplayOpen(true);
    syncDisplayQueryParam(true);
  };

  const exitKitchenDisplay = () => {
    setKitchenDisplayOpen(false);
    syncDisplayQueryParam(false);
  };

  return (
    <div className="min-h-screen bg-[#FDFBF5] dark:bg-[#0D1422] text-stone-900 dark:text-stone-100 flex flex-col">
      {kitchenDisplayOpen ? (
        <ErrorBoundary
          variant="page"
          scopeLabel="Kitchen display"
          resetKey={kitchenDisplayOpen}
          onDismiss={exitKitchenDisplay}
          dismissLabel="Exit display"
        >
          <Suspense fallback={<div className="flex items-center justify-center p-12 min-h-[300px]"><div className="w-8 h-8 border-4 border-brand-600 border-t-transparent rounded-full animate-spin" /></div>}>
            <KitchenDisplayView
              onExit={exitKitchenDisplay}
              onAddEvent={openAddEvent}
              onAddReminder={openAddReminder}
              onEditEvent={openEditEvent}
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <>
          <TopNav
            activeView={activeView}
            onSelectView={navigateToView}
            onAddEvent={() => openAddEvent()}
            onAddReminder={() => openAddReminder()}
            onAddBirthday={() => openAddEvent({ category: 'birthday' })}
            onScanLetter={() => openScanner(null)}
            onImportWorkRota={() => openWorkRota()}
            onOpenGoogleCalendar={() => openGoogleCalendar(null)}
            onOpenKitchenDisplay={openKitchenDisplay}
            mobileMoreOpen={mobileMoreOpen}
            onSetMobileMoreOpen={handleSetMobileMoreOpen}
          />

          <main className="flex-1 w-full max-w-[1400px] mx-auto px-safe pt-3.5 sm:pt-5 pb-[calc(5.25rem+var(--safe-bottom))] md:pb-[calc(2.5rem+var(--safe-bottom))]">
            <PWAInstallBanner />
            <CachedModeBanner />
            {dataLoading ? (
              <div className="space-y-3.5 sm:space-y-4 py-2 sm:py-4">
                <div className="h-14 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl animate-pulse" />
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                  <div className="lg:col-span-8 h-[480px] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl animate-pulse" />
                  <div className="lg:col-span-4 h-[340px] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl animate-pulse" />
                </div>
              </div>
            ) : (
              <ErrorBoundary
                variant="section"
                scopeLabel={VIEW_LABELS[activeView] || 'This view'}
                resetKey={`${activeView}:${viewingLetterId ?? ''}`}
              >
                <Suspense fallback={<div className="flex items-center justify-center p-12 min-h-[300px]"><div className="w-8 h-8 border-4 border-brand-600 border-t-transparent rounded-full animate-spin" /></div>}>
                  {activeView === 'planner' ? (
                    <DayPlannerView
                      onAddEvent={openAddEvent}
                      onAddReminder={openAddReminder}
                      onEditEvent={openEditEvent}
                      onScanLetter={() => openScanner(null)}
                      onViewLetterId={(id) => openLetterScreen(id, null)}
                      onNavigate={navigateToView}
                      focusRequest={plannerFocusRequest}
                    />
                  ) : activeView === 'calendar' ? (
                    <CalendarHomeView
                      onAddEvent={openAddEvent}
                      onEditEvent={openEditEvent}
                      onScanLetter={() => openScanner(null)}
                      onImportWorkRota={() => openWorkRota()}
                      onOpenGoogleCalendar={() => openGoogleCalendar(null)}
                      onViewLetterId={(id) => openLetterScreen(id, null)}
                      onNavigate={navigateToView}
                      focusRequest={calendarFocusRequest}
                    />
                  ) : activeView === 'hospital' ? (
                    <HospitalView
                      onAddEvent={openAddEvent}
                      onEditEvent={openEditEvent}
                      onScanLetter={(attach, mode) =>
                        openScanner(mode ? { attachEvent: attach ?? null, mode } : (attach ?? null))
                      }
                      onViewLetter={(letter) => openLetterScreen(letter.id, letter)}
                      onViewLetterId={(id) => openLetterScreen(id, null)}
                      focusRequest={hospitalFocusRequest}
                    />
                  ) : activeView === 'letter' ? (
                    <LetterDetailView
                      letterId={viewingLetterId}
                      initialLetter={viewingInitialLetter}
                      backLabel={VIEW_LABELS[letterReturnView] || 'Hospital'}
                      onBack={exitLetterScreen}
                      onSelectLetter={selectLetterInPlace}
                      onOpenEvent={(evt) => openEditEvent(evt)}
                    />
                  ) : activeView === 'work' ? (
                    <WorkView
                      onAddEvent={openAddEvent}
                      onEditEvent={openEditEvent}
                      onImportWorkRota={openWorkRota}
                      focusRequest={workFocusRequest}
                    />
                  ) : activeView === 'school' ? (
                    <SchoolView
                      events={events}
                      onEditEvent={openEditEvent}
                      onAddEvent={openAddEvent}
                      onOpenSettings={() => navigateToView('settings')}
                      focusRequest={schoolFocusRequest}
                    />
                  ) : activeView === 'birthdays' ? (
                    <BirthdaysView
                      events={events}
                      onEditEvent={openEditEvent}
                      onAddEvent={openAddEvent}
                    />
                  ) : activeView === 'notes' ? (
                    <NotesView onAddReminder={() => openAddReminder()} />
                  ) : (
                    <FamilySettingsView
                      onOpenGoogleCalendar={() => openGoogleCalendar(null)}
                      onEditEvent={openEditEvent}
                      onOpenKitchenDisplay={openKitchenDisplay}
                      onImportWorkRota={(profileId) => openWorkRota(profileId)}
                    />
                  )}
                </Suspense>
              </ErrorBoundary>
            )}
          </main>
        </>
      )}

      <ErrorBoundary
        variant="modal"
        scopeLabel="Event editor"
        resetKey={`${eventModalOpen}:${editingEvent?.id ?? ''}`}
        onDismiss={dismissModalWithHistory}
      >
        <EventModal
          open={eventModalOpen}
          editingEvent={editingEvent}
          defaultDate={defaultEventDate}
          defaultCategory={defaultEventCategory}
          displayMode={kitchenDisplayOpen}
          onClose={dismissModalWithHistory}
          onViewLetterId={(lid) => openLetterScreen(lid, null)}
          onScanAndAttach={kitchenDisplayOpen ? undefined : (evt) => openScanner(evt)}
          onSyncToGoogle={(evt) => openGoogleCalendar(evt)}
        />
      </ErrorBoundary>

      <ErrorBoundary
        variant="modal"
        scopeLabel="Reminder form"
        resetKey={quickReminderOpen}
        onDismiss={dismissModalWithHistory}
      >
        <QuickReminderModal
          open={quickReminderOpen}
          defaultDate={defaultReminderDate}
          defaultTopic={defaultReminderTopic}
          onClose={dismissModalWithHistory}
        />
      </ErrorBoundary>

      {(gcalModalOpen || scannerOpen || workRotaOpen) && (
        <Suspense
          fallback={
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/30 backdrop-blur-[1px]"
              role="status"
              aria-label="Loading dialog"
            >
              <div className="w-9 h-9 border-4 border-brand-600 border-t-transparent rounded-full animate-spin bg-white/80 dark:bg-[#152036]/80 p-1 shadow-md" />
            </div>
          }
        >
          {gcalModalOpen && (
            <ErrorBoundary
              variant="modal"
              scopeLabel="Google Calendar sync"
              resetKey={gcalModalOpen}
              onDismiss={dismissModalWithHistory}
            >
              <GoogleCalendarModal
                open={gcalModalOpen}
                initialEventToPush={gcalInitialEvent}
                onClose={dismissModalWithHistory}
              />
            </ErrorBoundary>
          )}

          {scannerOpen && (
            <ErrorBoundary
              variant="modal"
              scopeLabel="Letter scanner"
              resetKey={scannerOpen}
              onDismiss={dismissModalWithHistory}
            >
              <LetterScannerModal
                open={scannerOpen}
                attachToEvent={scannerAttachEvent}
                initialMode={scannerMode}
                onClose={dismissModalWithHistory}
              />
            </ErrorBoundary>
          )}

          {workRotaOpen && (
            <ErrorBoundary
              variant="modal"
              scopeLabel="Work rota importer"
              resetKey={workRotaOpen}
              onDismiss={dismissModalWithHistory}
            >
              <WorkRotaImportModal
                open={workRotaOpen}
                initialProfileId={workRotaProfileId}
                onClose={dismissModalWithHistory}
              />
            </ErrorBoundary>
          )}
        </Suspense>
      )}

      <OfflineIndicator />

      {/* Warm toast stack */}
      <ToastTray />
    </div>
  );
}

export default function App() {
  const [sharedTimetableToken, setSharedTimetableToken] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('timetable') || '').trim();
    } catch {
      return '';
    }
  });

  const handleExitSharedTimetable = useCallback(() => {
    setSharedTimetableToken('');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('timetable');
      window.history.replaceState(null, '', url.toString());
    } catch {
      // ignore history errors in embedded frames
    }
  }, []);

  if (sharedTimetableToken) {
    return (
      <ErrorBoundary>
        <SharedTimetableView
          token={sharedTimetableToken}
          onExitToApp={handleExitSharedTimetable}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <FamilyProvider>
        <WorkspaceShell />
      </FamilyProvider>
    </ErrorBoundary>
  );
}
