import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  Search,
  Square,
  Users,
  X,
} from 'lucide-react';
import { isImmediateHouseholdRole } from '../data/categories';
import type { FamilyProfile } from '../types';
import { MemberAvatar, MemberAvatarStack } from './MemberAvatar';

interface HouseholdFilterDropdownProps {
  profiles: FamilyProfile[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  className?: string;
  align?: 'left' | 'right';
  compact?: boolean;
}

export function HouseholdFilterDropdown({
  profiles,
  selectedIds,
  onChange,
  className = '',
  align = 'left',
  compact = false,
}: HouseholdFilterDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  // Only show immediate household (parents/carers & children) as selectable options.
  // Extended family, pets, and friends stay shown on the calendar by default.
  const immediateProfiles = useMemo(() => {
    return profiles
      .filter((p) => isImmediateHouseholdRole(p.role))
      .sort((a, b) => {
        if (a.role !== b.role) return a.role === 'parent' ? -1 : 1;
        return a.name.localeCompare(b.name, 'en-GB');
      });
  }, [profiles]);

  const hasNonHousehold = useMemo(
    () => profiles.some((p) => !isImmediateHouseholdRole(p.role)),
    [profiles]
  );

  const immediateIdSet = useMemo(
    () => new Set(immediateProfiles.map((p) => p.id)),
    [immediateProfiles]
  );

  const activeIds = useMemo(
    () => selectedIds.filter((id) => immediateIdSet.has(id)),
    [selectedIds, immediateIdSet]
  );

  const visibleOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return immediateProfiles;
    return immediateProfiles.filter((p) => p.name.toLowerCase().includes(q));
  }, [immediateProfiles, query]);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.max(220, Math.min(vw - margin * 2, 312));
    const rawLeft = align === 'right' ? rect.right - width : rect.left;
    const left = Math.round(Math.max(margin, Math.min(vw - width - margin, rawLeft)));
    const top = Math.round(Math.max(12, Math.min(vh - 180, rect.bottom + 8)));
    const maxHeight = Math.max(200, vh - top - 16);
    setMenuPosition({ top, left, width, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const handleReposition = () => {
      updateMenuPosition();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, updateMenuPosition]);

  if (immediateProfiles.length === 0) return null;

  const isEveryone = activeIds.length === 0;
  const selectedProfiles = immediateProfiles.filter((p) => activeIds.includes(p.id));

  const triggerSummary = (() => {
    if (isEveryone) return 'Everyone';
    if (selectedProfiles.length === 1) return selectedProfiles[0].name;
    if (selectedProfiles.length === 2) {
      return `${selectedProfiles[0].name} & ${selectedProfiles[1].name}`;
    }
    return `${selectedProfiles.length} of ${immediateProfiles.length} people`;
  })();

  const toggleProfile = (id: string) => {
    const next = activeIds.includes(id)
      ? activeIds.filter((x) => x !== id)
      : [...activeIds, id];

    // Selecting every immediate member individually normalises cleanly back to "Everyone"
    if (immediateProfiles.length > 1 && next.length === immediateProfiles.length) {
      onChange([]);
    } else {
      onChange(next);
    }
  };

  const handleReset = () => {
    onChange([]);
    setQuery('');
  };

  return (
    <div ref={containerRef} className={`relative inline-flex items-center gap-1.5 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`inline-flex items-center ${
          compact
            ? 'gap-1.5 px-2.5 py-1.5 min-h-[38px] max-w-[140px] sm:max-w-[220px] text-xs'
            : 'gap-2 px-3 py-2 min-h-[40px] sm:min-h-[38px] max-w-[220px] sm:max-w-[260px] text-xs sm:text-sm'
        } font-medium rounded-xl border transition-colors whitespace-nowrap ${
          !isEveryone || open
            ? 'bg-brand-50 dark:bg-brand-950/50 border-brand-300 dark:border-brand-700 text-brand-900 dark:text-gold-400'
            : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
        }`}
      >
        {selectedProfiles.length > 0 ? (
          <MemberAvatarStack
            memberIds={activeIds}
            profiles={selectedProfiles}
            size="xs"
            max={2}
            ringClassName="ring-2 ring-brand-50 dark:ring-[#152036]"
          />
        ) : (
          <Users className="w-4 h-4 shrink-0 text-stone-500 dark:text-stone-400" aria-hidden="true" />
        )}
        <span className="truncate tabular-nums">{triggerSummary}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {!isEveryone && (
        <button
          type="button"
          onClick={handleReset}
          aria-label="Show everyone"
          title="Reset to everyone"
          className="inline-flex items-center justify-center min-w-[38px] min-h-[42px] sm:min-h-[38px] px-2 text-xs text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}

      {open && (
        <div
          role="menu"
          aria-label="Filter by household member"
          style={
            menuPosition
              ? {
                  top: `${menuPosition.top}px`,
                  left: `${menuPosition.left}px`,
                  width: `${menuPosition.width}px`,
                  maxHeight: `${menuPosition.maxHeight}px`,
                }
              : undefined
          }
          className="fixed z-40 flex flex-col bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl shadow-xl overflow-hidden"
        >
          <div className="p-2 border-b border-[#ECE6D6] dark:border-[#223250]">
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={isEveryone}
              onClick={() => {
                handleReset();
                setOpen(false);
              }}
              className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left text-sm transition-colors ${
                isEveryone
                  ? 'bg-brand-50 dark:bg-brand-950/50 text-brand-900 dark:text-gold-400 font-semibold'
                  : 'text-stone-800 dark:text-stone-200 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]'
              }`}
            >
              <span className="truncate">Everyone (show all)</span>
              {isEveryone && <Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
            </button>
          </div>

          {immediateProfiles.length > 6 && (
            <div className="px-3 pt-2.5 pb-1">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Find household member..."
                  aria-label="Find household member"
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                />
              </div>
            </div>
          )}

          <div className="p-2 flex-1 min-h-0 max-h-64 overflow-y-auto space-y-0.5">
            <p className="px-3 py-1 text-[11px] font-medium text-stone-500 dark:text-stone-400">
              Household ({immediateProfiles.length})
            </p>
            {visibleOptions.length === 0 ? (
              <p className="px-3 py-4 text-xs text-stone-500 dark:text-stone-400 text-center">
                No matching household members.
              </p>
            ) : (
              visibleOptions.map((p) => {
                const checked = activeIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={checked}
                    onClick={() => toggleProfile(p.id)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors ${
                      checked
                        ? 'bg-[#F9F5E8] dark:bg-[#1C2A45] text-stone-950 dark:text-stone-50'
                        : 'text-stone-800 dark:text-stone-200 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {checked ? (
                        <CheckSquare
                          className="w-4 h-4 shrink-0 text-brand-700 dark:text-gold-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <Square
                          className="w-4 h-4 shrink-0 text-stone-400 dark:text-stone-500"
                          aria-hidden="true"
                        />
                      )}
                      <MemberAvatar profile={p} size="md" ariaHidden />
                      <span className="text-sm font-medium truncate">{p.name}</span>
                    </span>
                    <span className="text-xs text-stone-500 dark:text-stone-400 shrink-0">
                      {p.role === 'parent' ? 'Parent' : 'Child'}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="px-3 py-2.5 bg-[#FDFBF5] dark:bg-[#111A2B] border-t border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3">
            <p className="text-[11px] leading-snug text-stone-500 dark:text-stone-400">
              {hasNonHousehold
                ? 'Extended family, friends & pets always show.'
                : 'Other birthdays always show on the calendar.'}
            </p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3 py-1.5 min-h-[34px] text-xs font-semibold text-brand-800 dark:text-gold-400 hover:bg-[#ECE6D6] dark:hover:bg-[#1C2A45] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
