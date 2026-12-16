import React from 'react';
import {
  getContrastTextColor,
  resolveMemberColorHex,
} from '../data/categories';
import type { FamilyProfile, MemberColor, MemberColorPreset, MemberRole } from '../types';

export const AVATAR_RING_THEME: Record<MemberColorPreset, string> = {
  blue: 'ring-sky-200 dark:ring-sky-800/80',
  emerald: 'ring-emerald-200 dark:ring-emerald-800/80',
  amber: 'ring-amber-200 dark:ring-amber-800/80',
  rose: 'ring-rose-200 dark:ring-rose-800/80',
  violet: 'ring-fuchsia-200 dark:ring-fuchsia-800/80',
  cyan: 'ring-teal-200 dark:ring-teal-800/80',
  orange: 'ring-orange-200 dark:ring-orange-800/80',
  slate: 'ring-stone-300 dark:ring-stone-700',
};

export type AvatarProfileLike = Pick<
  FamilyProfile,
  'name' | 'initials' | 'role' | 'color'
> & { id?: string };

export type MemberAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<
  MemberAvatarSize,
  {
    circle: string;
    textSingle: string;
    textMulti: string;
    paw: string;
    badge: string;
    badgeIcon: string;
  }
> = {
  xs: {
    circle: 'w-5 h-5',
    textSingle: 'text-[9px]',
    textMulti: 'text-[8px]',
    paw: 'w-3 h-3',
    badge: 'w-3 h-3 -bottom-0.5 -right-0.5 border',
    badgeIcon: 'w-2 h-2',
  },
  sm: {
    circle: 'w-6 h-6',
    textSingle: 'text-[10px]',
    textMulti: 'text-[9px]',
    paw: 'w-3.5 h-3.5',
    badge: 'w-3.5 h-3.5 -bottom-0.5 -right-0.5 border-[1.5px]',
    badgeIcon: 'w-2 h-2',
  },
  md: {
    circle: 'w-8 h-8',
    textSingle: 'text-xs',
    textMulti: 'text-[10px]',
    paw: 'w-4 h-4',
    badge: 'w-3.5 h-3.5 -bottom-0.5 -right-0.5 border-[1.5px]',
    badgeIcon: 'w-2 h-2',
  },
  lg: {
    circle: 'w-10 h-10',
    textSingle: 'text-sm',
    textMulti: 'text-xs',
    paw: 'w-5 h-5',
    badge: 'w-4 h-4 -bottom-0.5 -right-0.5 border-2',
    badgeIcon: 'w-2.5 h-2.5',
  },
  xl: {
    circle: 'w-11 h-11',
    textSingle: 'text-base',
    textMulti: 'text-xs',
    paw: 'w-5 h-5',
    badge: 'w-4.5 h-4.5 -bottom-0.5 -right-0.5 border-2',
    badgeIcon: 'w-2.5 h-2.5',
  },
};

export function formatShortMemberName(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'Member';
  return clean.split(/\s+/)[0] || clean;
}

export function formatMemberTooltipList(names: string[]): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} & ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')} & ${clean[clean.length - 1]}`;
}

export function resolveProfilesByIds<T extends AvatarProfileLike>(
  memberIds: string[] | undefined,
  profileMap: Map<string, T>
): T[] {
  if (!memberIds || memberIds.length === 0) return [];
  const seen = new Set<string>();
  const resolved: T[] = [];
  for (const id of memberIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const prof = profileMap.get(id);
    if (prof) resolved.push(prof);
  }
  return resolved;
}

export function PetPawGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="4" r="2" />
      <circle cx="18" cy="8" r="2" />
      <circle cx="20" cy="16" r="2" />
      <path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />
    </svg>
  );
}

interface MemberAvatarProps {
  profile?: AvatarProfileLike | null;
  name?: string;
  initials?: string;
  role?: MemberRole;
  color?: MemberColor;
  size?: MemberAvatarSize;
  selected?: boolean;
  showRing?: boolean;
  ringOffsetClass?: string;
  cutoutRingClass?: string;
  showCheckBadge?: boolean;
  title?: string;
  ariaHidden?: boolean;
  className?: string;
}

export function MemberAvatar({
  profile,
  name,
  initials,
  role,
  color,
  size = 'sm',
  selected = false,
  showRing = false,
  ringOffsetClass = 'ring-offset-[#FAF7EE] dark:ring-offset-[#0D1526]',
  cutoutRingClass = '',
  showCheckBadge = selected,
  title,
  ariaHidden = true,
  className = '',
}: MemberAvatarProps) {
  const effectiveName = (profile?.name ?? name ?? '').trim();
  const effectiveRole: MemberRole = profile?.role ?? role ?? 'other';
  const effectiveColorKey: MemberColor = profile?.color ?? color ?? 'blue';
  const effectiveHex = resolveMemberColorHex(effectiveColorKey);
  const contrastTextHex = getContrastTextColor(effectiveHex);
  const effectiveInitial = (
    profile?.initials ||
    initials ||
    effectiveName.slice(0, 1) ||
    '?'
  )
    .trim()
    .slice(0, 2)
    .toUpperCase();
  const sizing = SIZE_CLASSES[size];
  const textSizeClass =
    effectiveInitial.length > 1 ? sizing.textMulti : sizing.textSingle;

  const ringClasses =
    selected && (showRing || selected)
      ? `ring-2 ring-offset-2 ${ringOffsetClass} ring-[#141E30] dark:ring-gold-400`
      : cutoutRingClass
        ? cutoutRingClass
        : '';

  return (
    <span
      title={title ?? (ariaHidden ? undefined : effectiveName || undefined)}
      aria-hidden={ariaHidden}
      style={{ backgroundColor: effectiveHex, color: contrastTextHex }}
      className={`relative ${sizing.circle} rounded-full inline-flex items-center justify-center shrink-0 font-bold leading-none tracking-tight select-none ${textSizeClass} ${ringClasses} ${className}`}
    >
      {effectiveRole === 'pet' ? (
        <PetPawGlyph className={sizing.paw} />
      ) : (
        <span>{effectiveInitial}</span>
      )}
      {showCheckBadge && (
        <span
          aria-hidden="true"
          className={`absolute ${sizing.badge} rounded-full bg-[#141E30] dark:bg-gold-400 text-white dark:text-stone-950 border-[#FDFBF5] dark:border-[#152036] flex items-center justify-center shadow-xs`}
        >
          <svg
            className={sizing.badgeIcon}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </span>
      )}
    </span>
  );
}

interface MemberAvatarStackProps {
  memberIds?: string[];
  profiles?: FamilyProfile[];
  profileMap?: Map<string, FamilyProfile>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  max?: number;
  ringClassName?: string;
  muted?: boolean;
  className?: string;
}

export function MemberAvatarStack({
  memberIds,
  profiles,
  profileMap,
  size = 'xs',
  max = 3,
  ringClassName = 'ring-2 ring-white dark:ring-[#152036]',
  muted = false,
  className = '',
}: MemberAvatarStackProps) {
  const resolved = React.useMemo(() => {
    if (!memberIds || memberIds.length === 0) return [];
    const lookup =
      profileMap ??
      (profiles ? new Map(profiles.map((p) => [p.id, p])) : null);
    if (!lookup) return [];
    return resolveProfilesByIds(memberIds, lookup);
  }, [memberIds, profiles, profileMap]);

  if (resolved.length === 0) return null;

  const visible = resolved.slice(0, max);
  const overflow = resolved.length - visible.length;
  const namesSummary = formatMemberTooltipList(resolved.map((p) => p.name));
  const isSingle = resolved.length === 1 && overflow === 0;
  const overlapClass = isSingle
    ? ''
    : size === 'lg' || size === 'md'
      ? '-space-x-2.5'
      : '-space-x-1.5';
  const sizing = SIZE_CLASSES[size];

  return (
    <span
      title={namesSummary}
      aria-label={namesSummary}
      className={`inline-flex items-center shrink-0 ${overlapClass} ${
        muted ? 'opacity-65' : ''
      } ${className}`}
    >
      {visible.map((p) => (
        <MemberAvatar
          key={p.id}
          profile={p}
          size={size}
          cutoutRingClass={isSingle ? '' : ringClassName}
          ariaHidden
        />
      ))}
      {overflow > 0 && (
        <span
          aria-hidden="true"
          className={`${sizing.circle} ${sizing.textMulti} rounded-full bg-[#ECE6D6] dark:bg-[#223250] text-stone-700 dark:text-stone-200 font-bold inline-flex items-center justify-center shrink-0 tabular-nums ${ringClassName}`}
        >
          +{overflow}
        </span>
      )}
      <span className="sr-only">{namesSummary}</span>
    </span>
  );
}

interface MemberAvatarSelectorProps {
  profiles: FamilyProfile[];
  selectedIds: string[];
  onToggle: (profileId: string) => void;
  size?: 'lg' | 'xl';
  ringOffsetClass?: string;
  allOption?: {
    active: boolean;
    label?: string;
    circleText?: string;
    onClick: () => void;
  };
  addButton?: {
    label?: string;
    onClick: () => void;
  };
  showCheckBadgeOnSelect?: boolean;
  nowrapScroll?: boolean;
  disabled?: boolean;
  className?: string;
}

export function MemberAvatarSelector({
  profiles,
  selectedIds,
  onToggle,
  size = 'xl',
  ringOffsetClass = 'ring-offset-[#FAF7EE] dark:ring-offset-[#0D1526]',
  allOption,
  addButton,
  showCheckBadgeOnSelect = true,
  nowrapScroll = false,
  disabled = false,
  className = '',
}: MemberAvatarSelectorProps) {
  const circleSize = size === 'lg' ? 'w-10 h-10' : 'w-11 h-11';
  const iconSize = size === 'lg' ? 'w-4 h-4' : 'w-4.5 h-4.5';
  const labelWidth = size === 'lg' ? 'max-w-[54px]' : 'max-w-[58px]';
  const gapClass = size === 'lg' ? 'gap-3' : 'gap-3.5';

  return (
    <div
      className={`${
        nowrapScroll
          ? 'flex items-start overflow-x-auto scrollbar-none py-1.5 px-1 -mx-1'
          : 'flex flex-wrap items-start py-0.5'
      } ${gapClass} ${className}`}
    >
      {allOption && (
        <button
          type="button"
          disabled={disabled}
          aria-pressed={allOption.active}
          onClick={allOption.onClick}
          title={allOption.label || 'Everyone'}
          className="group flex flex-col items-center gap-1.5 shrink-0 focus:outline-none disabled:opacity-50"
        >
          <span
            className={`relative ${circleSize} rounded-full flex items-center justify-center text-xs font-bold tracking-tight transition-transform group-active:scale-95 ${
              allOption.active
                ? `bg-[#141E30] text-white dark:bg-gold-400 dark:text-stone-950 ring-2 ring-offset-2 ${ringOffsetClass} ring-[#141E30] dark:ring-gold-400`
                : 'bg-[#ECE6D6] dark:bg-[#223250] text-stone-700 dark:text-stone-200 hover:bg-[#E2DAC4] dark:hover:bg-[#2B3E60]'
            }`}
          >
            {allOption.circleText || 'All'}
          </span>
          <span
            className={`text-[11px] leading-tight ${labelWidth} truncate ${
              allOption.active
                ? 'font-semibold text-stone-900 dark:text-stone-100'
                : 'font-medium text-stone-600 dark:text-stone-400'
            }`}
          >
            {allOption.label || 'Everyone'}
          </span>
        </button>
      )}

      {profiles.map((p) => {
        const active = selectedIds.includes(p.id);
        const shortName = formatShortMemberName(p.name);
        return (
          <button
            key={p.id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={p.name}
            onClick={() => onToggle(p.id)}
            className="group flex flex-col items-center gap-1.5 shrink-0 focus:outline-none disabled:opacity-50"
          >
            <MemberAvatar
              profile={p}
              size={size}
              showRing
              selected={active}
              showCheckBadge={showCheckBadgeOnSelect && active}
              ringOffsetClass={ringOffsetClass}
              className="transition-transform group-active:scale-95"
              ariaHidden
            />
            <span
              className={`text-[11px] leading-tight ${labelWidth} truncate ${
                active
                  ? 'font-semibold text-stone-900 dark:text-stone-100'
                  : 'font-medium text-stone-600 dark:text-stone-400'
              }`}
            >
              {shortName}
            </span>
          </button>
        );
      })}

      {addButton && (
        <button
          type="button"
          disabled={disabled}
          onClick={addButton.onClick}
          className="group flex flex-col items-center gap-1.5 shrink-0 focus:outline-none disabled:opacity-50"
        >
          <span
            className={`${circleSize} rounded-full border-2 border-dashed border-[#CFC5AB] dark:border-[#33486E] bg-white/60 dark:bg-[#111A2B]/60 text-stone-600 dark:text-stone-300 group-hover:bg-[#F4EFE0] dark:group-hover:bg-[#223250] flex items-center justify-center transition-colors`}
          >
            <svg
              className={iconSize}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14" />
              <path d="M12 5v14" />
            </svg>
          </span>
          <span className="text-[11px] font-medium text-stone-600 dark:text-stone-400 leading-tight whitespace-nowrap">
            {addButton.label || 'Add member'}
          </span>
        </button>
      )}
    </div>
  );
}
