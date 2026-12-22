import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellPlus,
  BookmarkCheck,
  Briefcase,
  Cake,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  Camera,
  ChevronDown,
  GraduationCap,
  LayoutGrid,
  LogOut,
  Monitor,
  Moon,
  Plus,
  Settings,
  Stethoscope,
  Sun,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { isBirthdayCategory } from '../data/categories';
import { APP_VERSION } from '../data/changelog';
import { useLiveTodayISO } from '../hooks/useLiveToday';
import type { AppView } from '../types';
import { deriveInitials, getNextBirthdayOccurrence } from '../utils/dateUtils';

interface TopNavProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onAddEvent: () => void;
  onAddReminder: () => void;
  onAddBirthday: () => void;
  onScanLetter: () => void;
  onImportWorkRota?: () => void;
  onOpenGoogleCalendar?: () => void;
  onOpenKitchenDisplay?: () => void;
  mobileMoreOpen?: boolean;
  onSetMobileMoreOpen?: (open: boolean) => void;
}

const DESKTOP_NAV: Array<{ id: AppView; label: string }> = [
  { id: 'planner', label: 'My Day' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'school', label: 'School' },
  { id: 'hospital', label: 'Hospital' },
  { id: 'work', label: 'Work' },
  { id: 'notes', label: 'Reminders' },
];

export function TopNav({
  activeView,
  onSelectView,
  onAddEvent,
  onAddReminder,
  onAddBirthday,
  onScanLetter,
  onImportWorkRota,
  onOpenGoogleCalendar,
  onOpenKitchenDisplay,
  mobileMoreOpen: controlledMoreOpen,
  onSetMobileMoreOpen,
}: TopNavProps) {
  const {
    user,
    household,
    profiles,
    events,
    reminders,
    googleCalendarConnected,
    theme,
    toggleTheme,
    signOut,
  } = useFamily();
  const [menuOpen, setMenuOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [internalMoreOpen, setInternalMoreOpen] = useState(false);
  const mobileMoreOpen = controlledMoreOpen ?? internalMoreOpen;

  const setMobileMoreOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(mobileMoreOpen) : next;
    if (resolved) setAddMenuOpen(false);
    if (onSetMobileMoreOpen) {
      onSetMobileMoreOpen(resolved);
    } else {
      setInternalMoreOpen(resolved);
    }
  };

  // When navigating directly from the More sheet to a view or modal, App.tsx
  // closes the sheet & updates history atomically without firing history.back().
  const closeBeforeNavigate = () => {
    setAddMenuOpen(false);
    if (!onSetMobileMoreOpen) {
      setInternalMoreOpen(false);
    }
  };

  const menuRef = useRef<HTMLDivElement | null>(null);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen && !addMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, addMenuOpen]);

  // Live lightweight counts for bottom bar badge & More tile subtitles
  const todayISO = useLiveTodayISO();
  const dueReminderCount = useMemo(
    () => reminders.filter((r) => !r.completed && Boolean(r.dueDate) && r.dueDate <= todayISO).length,
    [reminders, todayISO]
  );

  const birthdaySummary = useMemo(() => {
    const bdays = events.filter((e) => isBirthdayCategory(e.category));
    if (bdays.length === 0) return 'Add dates';
    const soon = bdays.filter((e) => getNextBirthdayOccurrence(e, todayISO).daysAway <= 30).length;
    if (soon > 0) return `${soon} in next 30d`;
    return `${bdays.length} saved`;
  }, [events, todayISO]);

  const workSummary = useMemo(() => {
    const upcoming = events.filter(
      (e) => e.category === 'work' && e.startDate >= todayISO && !/\(DO\)|\bDay off\b/i.test(e.title)
    ).length;
    return upcoming > 0 ? `${upcoming} upcoming` : 'Calendar & shifts';
  }, [events, todayISO]);

  const hospitalSummary = useMemo(() => {
    const upcoming = events.filter(
      (e) => e.category === 'health' && e.endDate >= todayISO
    ).length;
    return upcoming > 0 ? `${upcoming} upcoming` : 'Letters & visits';
  }, [events, todayISO]);

  const initials = deriveInitials(user?.displayName || user?.email || 'R');
  const moreTabActive =
    mobileMoreOpen ||
    activeView === 'work' ||
    activeView === 'birthdays' ||
    activeView === 'settings';

  return (
    <>
      {/* Desktop & Mobile Top Header (single row, compact 52px mobile height) */}
      <header className="sticky top-0 z-30 bg-[#FDFBF5]/94 dark:bg-[#0D1422]/94 backdrop-blur-md border-t-[3px] border-t-[#FFCB15] border-b border-[#E6DFCC] dark:border-[#223250] pt-safe no-print">
        <div className="max-w-[1400px] mx-auto px-safe h-[52px] md:h-16 compact-landscape-header flex items-center justify-between gap-2 md:gap-3 lg:gap-6">
          {/* Brand wordmark */}
          <button
            type="button"
            onClick={() => {
              closeBeforeNavigate();
              onSelectView('planner');
            }}
            className="flex items-center gap-2 sm:gap-2.5 text-left whitespace-nowrap shrink min-w-0 group"
          >
            <img
              src="/assets/rememberthings_icon.jpg"
              alt="Remember Things"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl object-cover shadow-xs ring-1 ring-brand-900/10 dark:ring-gold-400/25 group-hover:scale-105 transition-transform shrink-0"
            />
            <span className="font-display text-[15px] sm:text-lg font-extrabold tracking-tight flex items-center gap-0.5 sm:gap-1 truncate">
              <span className="text-brand-700 dark:text-gold-400">Remember</span>
              <span className="text-brand-900 dark:text-white">Things</span>
            </span>
            {household?.name && (
              <span className="hidden xl:inline text-xs text-stone-500 dark:text-stone-400 truncate max-w-[180px] pl-0.5">
                · {household.name}
              </span>
            )}
          </button>

          {/* Desktop 1-row navigation links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-0.5 lg:gap-1.5 min-w-0 overflow-x-auto scrollbar-none"
          >
            {DESKTOP_NAV.map((item) => {
              const active =
                activeView === item.id || (item.id === 'hospital' && activeView === 'letter');
              const showCount = item.id === 'notes' && dueReminderCount > 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectView(item.id)}
                  className={`px-2 lg:px-2.5 xl:px-3.5 py-2 text-xs lg:text-sm font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-gold-100/90 dark:bg-gold-400/15 text-brand-900 dark:text-gold-400 font-semibold'
                      : 'text-stone-600 dark:text-stone-300 hover:text-brand-900 dark:hover:text-white hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                  }`}
                >
                  <span>{item.label}</span>
                  {showCount && (
                    <span className="text-[11px] font-bold tabular-nums text-gold-700 dark:text-gold-400">
                      {dueReminderCount > 9 ? '9+' : dueReminderCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right actions */}
          <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
            {/* Global Quick Add menu (Event, Reminder, Scan letter, Work rota, Birthday) */}
            <div ref={addMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setAddMenuOpen((o) => !o);
                }}
                aria-expanded={addMenuOpen}
                aria-haspopup="menu"
                aria-label="Quick add event, reminder, or scan letter"
                className="inline-flex items-center gap-1 px-3 lg:px-3.5 min-h-[38px] md:min-h-[40px] py-1.5 text-xs lg:text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 text-gold-400 dark:text-brand-950 shrink-0" />
                <span>Add</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 opacity-80 transition-transform duration-150 shrink-0 ${
                    addMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {addMenuOpen && (
                <div
                  role="menu"
                  aria-label="Quick add menu"
                  className="absolute right-0 mt-2 w-56 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-xl py-1.5 z-50"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onAddEvent();
                    }}
                    className="w-full min-h-[46px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                  >
                    <span className="w-8 h-8 rounded-xl bg-brand-50 dark:bg-brand-900/60 text-brand-700 dark:text-gold-400 flex items-center justify-center shrink-0">
                      <CalendarPlus className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                        New event
                      </span>
                      <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                        School, club, appointment
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onAddReminder();
                    }}
                    className="w-full min-h-[46px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                  >
                    <span className="w-8 h-8 rounded-xl bg-gold-100 dark:bg-gold-400/15 text-gold-700 dark:text-gold-400 flex items-center justify-center shrink-0">
                      <BellPlus className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                        New reminder
                      </span>
                      <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                        PE kit, pet care, renewal
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onScanLetter();
                    }}
                    className="w-full min-h-[46px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                  >
                    <span className="w-8 h-8 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-400 flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                        Scan letter
                      </span>
                      <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                        Hospital photo or PDF
                      </span>
                    </span>
                  </button>

                  {onImportWorkRota && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAddMenuOpen(false);
                        onImportWorkRota();
                      }}
                      className="w-full min-h-[46px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                    >
                      <span className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <Briefcase className="w-4 h-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                          Import work rota
                        </span>
                        <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                          Shifts, LD / TW / N / DO
                        </span>
                      </span>
                    </button>
                  )}

                  <div className="my-1 border-t border-[#ECE6D6] dark:border-[#223250]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAddMenuOpen(false);
                      onAddBirthday();
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-left hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-3 transition-colors"
                  >
                    <span className="w-8 h-8 rounded-xl bg-fuchsia-50 dark:bg-fuchsia-950/50 text-fuchsia-700 dark:text-fuchsia-400 flex items-center justify-center shrink-0">
                      <Cake className="w-4 h-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 leading-tight">
                        Add birthday
                      </span>
                      <span className="block text-[11px] text-stone-500 dark:text-stone-400">
                        Yearly age &amp; milestone
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Desktop Account / Settings popover */}
            <div ref={menuRef} className="relative hidden md:block">
              <button
                type="button"
                onClick={() => {
                  setAddMenuOpen(false);
                  setMenuOpen((o) => !o);
                }}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Household and account menu"
                className={`inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1.5 rounded-xl border transition-colors ${
                  activeView === 'settings' || menuOpen
                    ? 'bg-white dark:bg-[#152036] border-[#CFC5AC] dark:border-[#3B527A]'
                    : 'bg-white/80 dark:bg-[#152036]/80 border-[#E6DFCC] dark:border-[#283A5C] hover:bg-white dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span className="w-7 h-7 rounded-lg bg-[#ECE6D6] dark:bg-[#283A5C] text-stone-800 dark:text-stone-100 text-xs font-semibold flex items-center justify-center">
                  {initials}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-2rem)] bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-xl py-1.5 z-40"
                >
                  <div className="px-3.5 py-2.5 border-b border-[#ECE6D6] dark:border-[#223250]">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                      {household?.name || 'My Family'}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                      {user?.displayName || user?.email}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSelectView('birthdays');
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-stone-700 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2.5">
                      <Cake className="w-4 h-4 text-fuchsia-600 dark:text-fuchsia-400" />
                      Birthdays
                    </span>
                    <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                      {birthdaySummary}
                    </span>
                  </button>

                  {onOpenKitchenDisplay && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenKitchenDisplay();
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-sm text-stone-700 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-2.5"
                    >
                      <Monitor className="w-4 h-4 text-gold-600 dark:text-gold-400" />
                      Kitchen display
                    </button>
                  )}

                  {onOpenGoogleCalendar && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenGoogleCalendar();
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-sm text-stone-700 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2.5">
                        <Calendar className="w-4 h-4 text-brand-700 dark:text-gold-400" />
                        Google Calendar
                      </span>
                      {googleCalendarConnected && (
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          On
                        </span>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onSelectView('settings');
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-stone-700 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-2.5"
                  >
                    <Settings className="w-4 h-4 text-stone-500" />
                    Family &amp; settings
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleTheme();
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-stone-700 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] flex items-center gap-2.5"
                  >
                    {theme === 'dark' ? (
                      <Sun className="w-4 h-4 text-amber-400" />
                    ) : (
                      <Moon className="w-4 h-4 text-stone-500" />
                    )}
                    {theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  </button>

                  <div className="my-1 border-t border-[#ECE6D6] dark:border-[#223250]" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      void signOut().catch(() => {});
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-sm text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 flex items-center gap-2.5"
                  >
                    <LogOut className="w-4 h-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Fixed 6-Tab Bottom Bar (60px + safe area) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#FDFBF5]/96 dark:bg-[#111A2B]/96 backdrop-blur-md border-t border-[#E6DFCC] dark:border-[#223250] pb-safe px-safe-inset no-print"
      >
        <div className="grid grid-cols-6 h-[60px]">
          {(
            [
              { id: 'planner', label: 'My Day', icon: CalendarCheck },
              { id: 'calendar', label: 'Calendar', icon: Calendar },
              { id: 'notes', label: 'Reminders', icon: BookmarkCheck, count: dueReminderCount },
              { id: 'school', label: 'School', icon: GraduationCap },
              { id: 'hospital', label: 'Hospital', icon: Stethoscope },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active =
              !mobileMoreOpen &&
              (activeView === tab.id || (tab.id === 'hospital' && activeView === 'letter'));
            const badgeCount = 'count' in tab ? tab.count : 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onSelectView(tab.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 px-0.5 min-w-0 min-h-[48px] transition-colors ${
                  active
                    ? 'text-brand-900 dark:text-gold-400 font-semibold'
                    : 'text-stone-500 dark:text-stone-400 font-medium'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-2.5 h-[2.5px] rounded-b-full bg-brand-700 dark:bg-gold-400"
                  />
                )}
                <span
                  className={`relative w-8 h-6 rounded-lg flex items-center justify-center transition-colors ${
                    active ? 'bg-gold-200/80 dark:bg-gold-400/18' : ''
                  }`}
                >
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  {badgeCount > 0 && (
                    <span
                      aria-label={`${badgeCount} due`}
                      className="absolute -top-1 -right-1.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-brand-700 dark:bg-gold-400 text-white dark:text-brand-950 text-[9px] font-bold leading-none flex items-center justify-center tabular-nums"
                    >
                      {badgeCount > 9 ? '9+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className="text-[10px] sm:text-[11px] tracking-tight leading-none truncate max-w-full">
                  {tab.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMoreOpen((o) => !o)}
            aria-expanded={mobileMoreOpen}
            aria-haspopup="dialog"
            className={`relative flex flex-col items-center justify-center gap-1 px-0.5 min-w-0 min-h-[48px] transition-colors ${
              moreTabActive
                ? 'text-brand-900 dark:text-gold-400 font-semibold'
                : 'text-stone-500 dark:text-stone-400 font-medium'
            }`}
          >
            {moreTabActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-2.5 h-[2.5px] rounded-b-full bg-brand-700 dark:bg-gold-400"
              />
            )}
            <span
              className={`w-8 h-6 rounded-lg flex items-center justify-center transition-colors ${
                moreTabActive ? 'bg-gold-200/80 dark:bg-gold-400/18' : ''
              }`}
            >
              {mobileMoreOpen ? (
                <X className="w-[18px] h-[18px] shrink-0" />
              ) : (
                <LayoutGrid className="w-[18px] h-[18px] shrink-0" />
              )}
            </span>
            <span className="text-[10px] sm:text-[11px] tracking-tight leading-none truncate max-w-full">
              More
            </span>
          </button>
        </div>
      </nav>

      {/* Reworked Mobile "More" Compact 2-Column Icon Tile Sheet */}
      {mobileMoreOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 flex items-end no-print"
          role="dialog"
          aria-modal="true"
          aria-label="More navigation and settings"
        >
          <div
            className="fixed inset-0 bg-stone-950/50 backdrop-blur-xs"
            onClick={() => setMobileMoreOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full bg-[#FDFBF5] dark:bg-[#111A2B] border-t border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl px-4 pt-2.5 pb-[max(1.25rem,var(--safe-bottom))] space-y-3.5 shadow-2xl max-h-[calc(90dvh-var(--safe-top))] overflow-y-auto">
            {/* Drag handle affordance */}
            <div className="flex justify-center">
              <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-[#33486E]" />
            </div>

            {/* Compact household header */}
            <div className="flex items-center justify-between gap-3 px-0.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-brand-700 dark:bg-gold-400 text-white dark:text-brand-950 text-xs font-bold flex items-center justify-center shrink-0">
                  {initials}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-display font-bold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    {household?.name || 'My Family'}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 truncate leading-tight">
                    {user?.displayName || user?.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close more menu"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-white rounded-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 2-Column Icon Tile Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onSelectView('hospital');
                }}
                className={`min-h-[68px] p-3 rounded-2xl border text-left flex items-center gap-3 active:scale-[0.98] transition-all ${
                  activeView === 'hospital' || activeView === 'letter'
                    ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                  <Stethoscope className="w-4.5 h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    Hospital
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums mt-0.5">
                    {hospitalSummary}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onSelectView('birthdays');
                }}
                className={`min-h-[68px] p-3 rounded-2xl border text-left flex items-center gap-3 active:scale-[0.98] transition-all ${
                  activeView === 'birthdays'
                    ? 'bg-fuchsia-50/90 dark:bg-fuchsia-950/40 border-fuchsia-300 dark:border-fuchsia-700'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span className="w-9 h-9 rounded-xl bg-fuchsia-100 dark:bg-fuchsia-950/70 text-fuchsia-700 dark:text-fuchsia-300 flex items-center justify-center shrink-0">
                  <Cake className="w-4.5 h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    Birthdays
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums mt-0.5">
                    {birthdaySummary}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onScanLetter();
                }}
                className="min-h-[68px] p-3 rounded-2xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 active:scale-[0.98] transition-all"
              >
                <span className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                  <Camera className="w-4.5 h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    Scan letter
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                    Photo or PDF
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onSelectView('work');
                }}
                className={`min-h-[68px] p-3 rounded-2xl border text-left flex items-center gap-3 active:scale-[0.98] transition-all ${
                  activeView === 'work'
                    ? 'bg-indigo-50/90 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <Briefcase className="w-4.5 h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    Work
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums mt-0.5">
                    {workSummary}
                  </span>
                </span>
              </button>

              {onOpenKitchenDisplay && (
                <button
                  type="button"
                  onClick={() => {
                    closeBeforeNavigate();
                    onOpenKitchenDisplay();
                  }}
                  className="min-h-[68px] p-3 rounded-2xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 active:scale-[0.98] transition-all"
                >
                  <span className="w-9 h-9 rounded-xl bg-gold-100 dark:bg-gold-400/18 text-gold-700 dark:text-gold-400 flex items-center justify-center shrink-0">
                    <Monitor className="w-4.5 h-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                      Kitchen board
                    </span>
                    <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                      Echo Show / tablet
                    </span>
                  </span>
                </button>
              )}

              {onOpenGoogleCalendar && (
                <button
                  type="button"
                  onClick={() => {
                    closeBeforeNavigate();
                    onOpenGoogleCalendar();
                  }}
                  className="min-h-[68px] p-3 rounded-2xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 active:scale-[0.98] transition-all"
                >
                  <span className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                    <Calendar className="w-4.5 h-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                      Google Cal
                    </span>
                    <span
                      className={`block text-[11px] truncate mt-0.5 ${
                        googleCalendarConnected
                          ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                          : 'text-stone-500 dark:text-stone-400'
                      }`}
                    >
                      {googleCalendarConnected ? 'Connected' : 'Sync calendar'}
                    </span>
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeBeforeNavigate();
                  onSelectView('settings');
                }}
                className={`min-h-[68px] p-3 rounded-2xl border text-left flex items-center gap-3 active:scale-[0.98] transition-all ${
                  activeView === 'settings'
                    ? 'bg-brand-50 dark:bg-brand-900/60 border-brand-300 dark:border-gold-400/60'
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span className="w-9 h-9 rounded-xl bg-[#ECE6D6] dark:bg-[#223250] text-brand-800 dark:text-stone-200 flex items-center justify-center shrink-0">
                  <Settings className="w-4.5 h-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    Settings
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums mt-0.5">
                    {profiles.length} {profiles.length === 1 ? 'profile' : 'profiles'}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleTheme();
                  setMobileMoreOpen(false);
                }}
                className="min-h-[68px] p-3 rounded-2xl border bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] text-left flex items-center gap-3 active:scale-[0.98] transition-all"
              >
                <span className="w-9 h-9 rounded-xl bg-amber-100/80 dark:bg-[#223250] text-amber-700 dark:text-gold-400 flex items-center justify-center shrink-0">
                  {theme === 'dark' ? (
                    <Sun className="w-4.5 h-4.5" />
                  ) : (
                    <Moon className="w-4.5 h-4.5" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-stone-900 dark:text-stone-100 truncate leading-tight">
                    {theme === 'dark' ? 'Light mode' : 'Dark mode'}
                  </span>
                  <span className="block text-[11px] text-stone-500 dark:text-stone-400 truncate mt-0.5">
                    Switch theme
                  </span>
                </span>
              </button>
            </div>

            {/* Quiet separated footer */}
            <div className="pt-2 border-t border-[#E6DFCC] dark:border-[#223250] flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                RememberThings v{APP_VERSION}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  void signOut().catch(() => {});
                }}
                className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 inline-flex items-center gap-1.5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
