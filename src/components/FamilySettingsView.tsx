import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Cake,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  History,
  Link2,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  UserMinus,
  Users,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { formatFirestoreUserError } from '../lib/firebase';
import {
  BANK_HOLIDAY_REGIONS,
  MEMBER_COLORS,
  MEMBER_ROLES,
  PRESET_COLOR_KEYS,
  getContrastTextColor,
  isPresetMemberColor,
  normalizeHexColor,
  resolveMemberColorHex,
} from '../data/categories';
import { APP_VERSION, CHANGE_TYPE_LABELS, CHANGELOG_ENTRIES } from '../data/changelog';
import {
  AUTO_DISPLAY_STORAGE_KEY,
  LIMITS,
  type BankHolidayRegion,
  type FamilyEvent,
  type FamilyProfile,
  type HouseholdAccessMember,
  type MemberColor,
  type MemberRole,
} from '../types';
import { formatShortDate } from '../utils/dateUtils';
import { DEFAULT_WORK_SHIFT_HOURS } from '../utils/workRotaUtils';
import { BankHolidaysSection } from './BankHolidaysSection';
import { BinCollectionSettingsSection } from './BinCollectionSettingsSection';
import { GoogleSignInButton } from './GoogleSignInButton';
import { MemberAvatar } from './MemberAvatar';
import { PageHeader } from './PageHeader';
import { isNativePlatform } from '../lib/nativePlatform';
import { DeviceNotificationsSection, PWAInstallSettingsSection } from './PWAInstallControls';

const COLOR_KEYS = PRESET_COLOR_KEYS;

interface FamilySettingsViewProps {
  onOpenGoogleCalendar?: () => void;
  onEditEvent?: (event: FamilyEvent) => void;
  onOpenKitchenDisplay?: () => void;
  onImportWorkRota?: (profileId?: string) => void;
}

export function FamilySettingsView({
  onOpenGoogleCalendar,
  onEditEvent,
  onOpenKitchenDisplay,
  onImportWorkRota,
}: FamilySettingsViewProps) {
  const {
    user,
    household,
    accessMembers,
    profiles,
    workRotas,
    binSettings,
    binSchedule,
    isOwner,
    theme,
    toggleTheme,
    showToast,
    updateHouseholdSettings,
    rotateInviteCode,
    removeAccessMember,
    linkAccessMemberProfile,
    leaveHousehold,
    addProfile,
    updateProfile,
    deleteProfile,
    clearWorkRotaForProfile,
    googleCalendarConnected,
    connectGoogleCalendar,
    clearGoogleCalendarSession,
  } = useFamily();
  const [connectingGcal, setConnectingGcal] = useState(false);
  const [changelogExpanded, setChangelogExpanded] = useState(false);
  const [memberFormOpen, setMemberFormOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [regionalOpen, setRegionalOpen] = useState(false);
  const [bankHolidaysOpen, setBankHolidaysOpen] = useState(false);
  const [binsOpen, setBinsOpen] = useState(false);
  const [rotasOpen, setRotasOpen] = useState(false);
  const [kitchenOpen, setKitchenOpen] = useState(false);
  const [autoOpenDisplay, setAutoOpenDisplay] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_DISPLAY_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [copiedDisplayUrl, setCopiedDisplayUrl] = useState<'show8' | 'tablet' | null>(null);

  const [hhName, setHhName] = useState(household?.name || '');
  const [region, setRegion] = useState<BankHolidayRegion>(
    household?.bankHolidayRegion || 'england-and-wales'
  );
  const [councilName, setCouncilName] = useState(household?.councilName || '');
  const [councilPostcode, setCouncilPostcode] = useState(household?.councilPostcode || '');
  const [savingHousehold, setSavingHousehold] = useState(false);

  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberRole, setMemberRole] = useState<MemberRole>('child');
  const [memberColor, setMemberColor] = useState<MemberColor>('blue');
  const [memberHexDraft, setMemberHexDraft] = useState<string>(
    MEMBER_COLORS.blue.hex.toUpperCase()
  );
  const [memberBirthYear, setMemberBirthYear] = useState('');
  const [memberBirthDate, setMemberBirthDate] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [confirmDeleteProfileId, setConfirmDeleteProfileId] = useState<string | null>(null);
  const [deletingProfileId, setDeletingProfileId] = useState<string | null>(null);
  const [confirmClearRotaProfileId, setConfirmClearRotaProfileId] = useState<string | null>(null);
  const [clearingRotaProfileId, setClearingRotaProfileId] = useState<string | null>(null);
  const [linkingUid, setLinkingUid] = useState<string | null>(null);

  const profileMap = useMemo(() => {
    const map = new Map<string, FamilyProfile>();
    for (const p of profiles) {
      map.set(p.id, p);
    }
    return map;
  }, [profiles]);

  const linkedAccountByProfileId = useMemo(() => {
    const map = new Map<string, HouseholdAccessMember>();
    for (const member of accessMembers) {
      if (member.linkedProfileId && profileMap.has(member.linkedProfileId)) {
        map.set(member.linkedProfileId, member);
      }
    }
    return map;
  }, [accessMembers, profileMap]);

  const handleLinkAccountProfile = async (memberUid: string, nextProfileId: string) => {
    setLinkingUid(memberUid);
    try {
      await linkAccessMemberProfile(memberUid, nextProfileId);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not update account link.'), 'error');
    } finally {
      setLinkingUid(null);
    }
  };

  const hhDirtyRef = useRef(false);
  const lastHhIdRef = useRef(household?.id || '');
  const copyInviteTimerRef = useRef<number | null>(null);
  const copyDisplayTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyInviteTimerRef.current !== null) window.clearTimeout(copyInviteTimerRef.current);
      if (copyDisplayTimerRef.current !== null) window.clearTimeout(copyDisplayTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!household) return;
    if (household.id !== lastHhIdRef.current || !hhDirtyRef.current) {
      lastHhIdRef.current = household.id;
      hhDirtyRef.current = false;
      setHhName(household.name);
      setRegion(household.bankHolidayRegion);
      setCouncilName(household.councilName);
      setCouncilPostcode(household.councilPostcode);
    }
  }, [household]);

  const handleSaveHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hhName.trim()) return;
    setSavingHousehold(true);
    try {
      await updateHouseholdSettings({
        name: hhName.trim(),
        bankHolidayRegion: region,
        councilName: councilName.trim(),
        councilPostcode: councilPostcode.trim().toUpperCase(),
      });
      hhDirtyRef.current = false;
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save household settings.'), 'error');
    } finally {
      setSavingHousehold(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!household?.inviteCode) return;
    try {
      await navigator.clipboard.writeText(household.inviteCode);
      setCopied(true);
      showToast('Invite code copied to clipboard', 'success');
      if (copyInviteTimerRef.current !== null) {
        window.clearTimeout(copyInviteTimerRef.current);
      }
      copyInviteTimerRef.current = window.setTimeout(() => {
        copyInviteTimerRef.current = null;
        setCopied(false);
      }, 2000);
    } catch {
      showToast('Copy failed — please select and copy the code manually.', 'error');
    }
  };

  const handleRotateInvite = async () => {
    if (!confirmRotate) {
      setConfirmRotate(true);
      return;
    }
    setRotating(true);
    try {
      await rotateInviteCode();
      setConfirmRotate(false);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not regenerate invite code.'), 'error');
    } finally {
      setRotating(false);
    }
  };

  const selectMemberColor = (next: MemberColor) => {
    setMemberColor(next);
    setMemberHexDraft(resolveMemberColorHex(next).toUpperCase());
  };

  const resetProfileForm = () => {
    const fallbackColor = COLOR_KEYS[profiles.length % COLOR_KEYS.length];
    setEditingProfileId(null);
    setMemberName('');
    setMemberRole('child');
    selectMemberColor(fallbackColor);
    setMemberBirthYear('');
    setMemberBirthDate('');
    setMemberEmail('');
    setMemberFormOpen(false);
  };

  const startEditProfile = (p: FamilyProfile) => {
    setEditingProfileId(p.id);
    setMemberName(p.name);
    setMemberRole(p.role);
    selectMemberColor(p.color);
    setMemberBirthYear(p.birthYear ? String(p.birthYear) : '');
    setMemberBirthDate(p.birthDate || '');
    setMemberEmail(p.email || '');
    setConfirmDeleteProfileId(null);
    setMemberFormOpen(true);
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberName.trim()) return;
    setSavingProfile(true);
    try {
      const cleanDate = memberBirthDate.trim();
      const parsedYear = cleanDate
        ? Number.parseInt(cleanDate.slice(0, 4), 10)
        : memberBirthYear.trim()
          ? Number.parseInt(memberBirthYear.trim(), 10)
          : null;
      const resolvedColor: MemberColor = isPresetMemberColor(memberColor)
        ? memberColor
        : resolveMemberColorHex(memberColor);
      const payload = {
        name: memberName.trim(),
        role: memberRole,
        color: resolvedColor,
        birthDate: cleanDate,
        birthYear:
          parsedYear && parsedYear >= LIMITS.BIRTH_YEAR_MIN && parsedYear <= LIMITS.BIRTH_YEAR_MAX
            ? parsedYear
            : null,
        email: memberEmail.trim().toLowerCase(),
      };
      if (editingProfileId) {
        await updateProfile(editingProfileId, payload);
      } else {
        await addProfile(payload);
      }
      resetProfileForm();
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not save member details.'), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (id: string) => {
    if (deletingProfileId === id) return;
    if (confirmDeleteProfileId !== id) {
      setConfirmDeleteProfileId(id);
      return;
    }
    setDeletingProfileId(id);
    try {
      await deleteProfile(id);
      if (editingProfileId === id) resetProfileForm();
      setConfirmDeleteProfileId(null);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not delete member.'), 'error');
    } finally {
      setDeletingProfileId(null);
    }
  };

  const handleClearWorkRota = async (profileId: string, profileName: string) => {
    if (confirmClearRotaProfileId !== profileId) {
      setConfirmClearRotaProfileId(profileId);
      return;
    }
    setClearingRotaProfileId(profileId);
    try {
      await clearWorkRotaForProfile(profileId, profileName);
      setConfirmClearRotaProfileId(null);
    } catch (err) {
      showToast(formatFirestoreUserError(err, 'Could not clear work rota.'), 'error');
    } finally {
      setClearingRotaProfileId(null);
    }
  };

  const activeRegionLabel =
    BANK_HOLIDAY_REGIONS.find((r) => r.id === region)?.label || 'England & Wales';

  return (
    <div className="space-y-3.5 sm:space-y-4 max-w-4xl">
      <PageHeader
        title="Family & settings"
        subtitle="Manage household members, invites, bank holidays, rotas, and Kitchen display."
      />

      <div className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-stone-500 dark:text-stone-400 px-0.5">
          Household &amp; members
        </p>

      {/* People / Family Profiles */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Family, extended family &amp; pets ({profiles.length})
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              Tap anyone to edit details, colour, or birthday sync.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (memberFormOpen && editingProfileId) {
                resetProfileForm();
              } else {
                if (!memberFormOpen) {
                  selectMemberColor(COLOR_KEYS[profiles.length % COLOR_KEYS.length]);
                }
                setMemberFormOpen((o) => !o);
              }
            }}
            aria-expanded={memberFormOpen}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
              memberFormOpen
                ? 'bg-[#1D2939] dark:bg-stone-100 text-white dark:text-stone-950 border-[#1D2939] dark:border-stone-100'
                : 'text-stone-700 dark:text-stone-200 bg-[#FDFBF5] dark:bg-[#111A2B] border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
            }`}
          >
            <Plus className={`w-3.5 h-3.5 transition-transform ${memberFormOpen ? 'rotate-45' : ''}`} />
            {memberFormOpen ? 'Close form' : 'Add member'}
          </button>
        </div>

        {profiles.length > 0 && (
          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {profiles.map((p) => {
              const roleLabel = MEMBER_ROLES.find((r) => r.id === p.role)?.label || p.role;
              const linkedAccount = linkedAccountByProfileId.get(p.id);
              return (
                <div
                  key={p.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45]"
                >
                  <button
                    type="button"
                    onClick={() => startEditProfile(p)}
                    className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                  >
                    <MemberAvatar profile={p} size="md" ariaHidden />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                        {p.name}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums flex flex-wrap items-center gap-x-1.5">
                        <span className="inline-flex items-center gap-1">
                          {p.role === 'relative' && <Users className="w-3 h-3" />}
                          {roleLabel}
                        </span>
                        {p.birthDate ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-fuchsia-800 dark:text-fuchsia-300">
                              <Cake className="w-3 h-3" />
                              {formatShortDate(p.birthDate)} {p.birthDate.slice(0, 4)}
                            </span>
                          </>
                        ) : p.birthYear ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Born {p.birthYear}</span>
                          </>
                        ) : null}
                        {linkedAccount && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-brand-700 dark:text-gold-300 font-medium">
                              <Link2 className="w-3 h-3 shrink-0" />
                              {linkedAccount.displayName}
                              {linkedAccount.uid === user?.uid ? ' (you)' : ''}
                            </span>
                          </>
                        )}
                        {p.email && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{p.email}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={deletingProfileId === p.id}
                    onClick={() => void handleDeleteProfile(p.id)}
                    className={`px-2.5 py-1 text-xs rounded-lg transition-colors inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50 ${
                      confirmDeleteProfileId === p.id
                        ? 'bg-rose-600 text-white'
                        : 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {confirmDeleteProfileId === p.id && 'Confirm'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {memberFormOpen && (
        <form
          onSubmit={handleProfileSubmit}
          className="px-4 py-3.5 bg-[#FDFBF5] dark:bg-[#111A2B] border-t border-[#ECE6D6] dark:border-[#223250] space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              required
              maxLength={LIMITS.PROFILE_NAME_MAX}
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Member name"
              className="sm:col-span-3 px-3 py-2 text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
            <select
              aria-label="Member role"
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as MemberRole)}
              className="sm:col-span-3 px-3 py-2 text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            >
              {MEMBER_ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
            <div className="sm:col-span-3 relative">
              <input
                type="date"
                value={memberBirthDate}
                onChange={(e) => {
                  setMemberBirthDate(e.target.value);
                  if (e.target.value) {
                    setMemberBirthYear(e.target.value.slice(0, 4));
                  }
                }}
                aria-label="Birthday date optional (auto-adds yearly calendar event)"
                title="Birthday (optional — auto-adds to calendar)"
                className="w-full px-3 py-2 text-sm tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
              />
            </div>
            <input
              type="email"
              maxLength={LIMITS.PROFILE_EMAIL_MAX}
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              aria-label="Sign-in email optional"
              placeholder="Sign-in email (optional)"
              className="sm:col-span-3 px-3 py-2 text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
            />
          </div>
          <p className="text-[11px] text-stone-500 dark:text-stone-400">
            Adding a birthday auto-adds a yearly event. Adding a sign-in email lets that person join this household automatically on sign-in.
          </p>

          {(() => {
            const activeHex = resolveMemberColorHex(memberColor);
            const isCustomHex = !isPresetMemberColor(memberColor);
            const customContrast = getContrastTextColor(activeHex);
            return (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <MemberAvatar
                    name={memberName.trim() || 'M'}
                    role={memberRole}
                    color={activeHex}
                    size="md"
                    ariaHidden
                    className="ring-2 ring-[#E6DFCC] dark:ring-[#33486E]"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-stone-500 dark:text-stone-400 mr-0.5">Colour:</span>
                    {COLOR_KEYS.map((key) => {
                      const presetHex = MEMBER_COLORS[key].hex;
                      const isSelected = memberColor === key || (!isCustomHex && activeHex === presetHex);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => selectMemberColor(key)}
                          aria-label={`Select ${MEMBER_COLORS[key].label}`}
                          title={MEMBER_COLORS[key].label}
                          style={{ backgroundColor: presetHex }}
                          className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform ${
                            isSelected
                              ? 'ring-2 ring-offset-2 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#111A2B] scale-105'
                              : 'opacity-75 hover:opacity-100'
                          }`}
                        >
                          {isSelected && (
                            <Check
                              className="w-3 h-3"
                              style={{ color: getContrastTextColor(presetHex) }}
                            />
                          )}
                        </button>
                      );
                    })}

                    {/* Circular native custom colour picker */}
                    <label
                      title="Pick any custom colour"
                      className={`relative w-6 h-6 rounded-full flex items-center justify-center cursor-pointer transition-transform border border-[#DAD1BA] dark:border-[#33486E] ${
                        isCustomHex
                          ? 'ring-2 ring-offset-2 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#111A2B] scale-105'
                          : 'hover:scale-105'
                      }`}
                      style={
                        isCustomHex
                          ? { backgroundColor: activeHex }
                          : {
                              background:
                                'conic-gradient(#ef4444, #f59e0b, #10b981, #06b6d4, #6366f1, #ec4899, #ef4444)',
                            }
                      }
                    >
                      <input
                        type="color"
                        aria-label="Pick custom member colour"
                        value={activeHex}
                        onChange={(e) => selectMemberColor(e.target.value)}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      />
                      {isCustomHex ? (
                        <Palette className="w-3 h-3 pointer-events-none" style={{ color: customContrast }} />
                      ) : (
                        <span className="w-2.5 h-2.5 rounded-full bg-white/90 dark:bg-[#111A2B]/90 pointer-events-none" />
                      )}
                    </label>

                    <input
                      type="text"
                      value={memberHexDraft}
                      maxLength={7}
                      spellCheck={false}
                      aria-label="Hex colour code"
                      placeholder="#RRGGBB"
                      onChange={(e) => {
                        const raw = e.target.value.toUpperCase();
                        setMemberHexDraft(raw);
                        if (/^#[0-9A-F]{6}$/i.test(raw.trim()) || /^[0-9A-F]{6}$/i.test(raw.trim())) {
                          const normalized = normalizeHexColor(raw);
                          if (normalized) setMemberColor(normalized);
                        }
                      }}
                      onBlur={() => {
                        const normalized = normalizeHexColor(memberHexDraft);
                        if (normalized) {
                          selectMemberColor(normalized);
                        } else {
                          setMemberHexDraft(resolveMemberColorHex(memberColor).toUpperCase());
                        }
                      }}
                      className="w-[82px] px-2 py-1 text-xs font-mono uppercase tabular-nums bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-800 dark:text-stone-100 focus:outline-none focus:border-brand-700 dark:focus:border-gold-400"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={resetProfileForm}
                    className="px-3 py-1.5 text-xs font-medium text-stone-600 dark:text-stone-300 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl hover:bg-white dark:hover:bg-[#1C2A45]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile || !memberName.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingProfile ? 'Saving...' : editingProfileId ? 'Save member' : 'Add member'}
                  </button>
                </div>
              </div>
            );
          })()}

          {editingProfileId && (() => {
            const currentLinked = linkedAccountByProfileId.get(editingProfileId);
            const isLinkedToMe = Boolean(user && currentLinked?.uid === user.uid);
            return (
              <div className="pt-2.5 border-t border-[#ECE6D6] dark:border-[#223250] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-stone-700 dark:text-stone-200 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-brand-700 dark:text-gold-400 shrink-0" />
                    Linked Google sign-in
                  </p>
                  <p className="text-[11px] text-stone-500 dark:text-stone-400">
                    {isOwner
                      ? 'Choose which connected Google account belongs to this member.'
                      : currentLinked && !isLinkedToMe
                        ? `Linked to ${currentLinked.displayName}. Only the household owner can change someone else's link.`
                        : 'Link or unlink your own Google sign-in with this member.'}
                  </p>
                </div>

                {isOwner ? (
                  <select
                    aria-label="Linked Google sign-in"
                    disabled={linkingUid !== null}
                    value={currentLinked?.uid || ''}
                    onChange={(e) => {
                      const nextUid = e.target.value;
                      if (!nextUid && currentLinked) {
                        void handleLinkAccountProfile(currentLinked.uid, '');
                      } else if (nextUid) {
                        void handleLinkAccountProfile(nextUid, editingProfileId);
                      }
                    }}
                    className="sm:w-56 px-3 py-1.5 text-xs bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 disabled:opacity-50"
                  >
                    <option value="">Not linked</option>
                    {accessMembers.map((acc) => (
                      <option key={acc.uid} value={acc.uid}>
                        {acc.displayName}
                        {acc.uid === user?.uid ? ' (you)' : ''}
                      </option>
                    ))}
                  </select>
                ) : user && (!currentLinked || isLinkedToMe) ? (
                  <button
                    type="button"
                    disabled={linkingUid !== null}
                    onClick={() =>
                      void handleLinkAccountProfile(user.uid, isLinkedToMe ? '' : editingProfileId)
                    }
                    className="px-3 py-1.5 text-xs font-medium border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-700 dark:text-stone-200 bg-white dark:bg-[#152036] hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] disabled:opacity-50 whitespace-nowrap"
                  >
                    {linkingUid === user.uid
                      ? 'Saving...'
                      : isLinkedToMe
                        ? 'Unlink my account'
                        : 'Link to my account'}
                  </button>
                ) : null}
              </div>
            );
          })()}
        </form>
        )}
      </section>

      {/* Household Sharing & Invite Code (collapsible accordion) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setShareOpen((o) => !o)}
          aria-expanded={shareOpen}
          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors ${
            shareOpen ? 'border-b border-[#ECE6D6] dark:border-[#223250]' : ''
          }`}
        >
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Share this household
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
              Invite code: <span className="font-mono font-semibold text-stone-700 dark:text-stone-200">{household?.inviteCode || '—'}</span> · {accessMembers.length} {accessMembers.length === 1 ? 'account' : 'accounts'}
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-stone-400 shrink-0 transition-transform ${shareOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {shareOpen && (
          <div className="p-4 space-y-4">
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Share this private invite code with another parent or carer. Anyone signed in with Google can join and sync events and scanned letters in real time.
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="px-3.5 py-2 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl font-mono text-sm tracking-[0.18em] text-stone-900 dark:text-stone-100 tabular-nums select-all">
                {household?.inviteCode || '—'}
              </div>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy code'}
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={handleRotateInvite}
                  disabled={rotating}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl border transition-colors whitespace-nowrap ${
                    confirmRotate
                      ? 'bg-amber-600 border-amber-600 text-white hover:bg-amber-700'
                      : 'border-[#DAD1BA] dark:border-[#33486E] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#223250]'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rotating ? 'animate-spin' : ''}`} />
                  {confirmRotate ? 'Confirm new code' : 'Regenerate'}
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-[#ECE6D6] dark:border-[#223250] space-y-2">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
                  Connected accounts ({accessMembers.length})
                </p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  To add an existing Google sign-in, share the code above so they can sign in → Join with code, then link their account to a family member below.
                </p>
              </div>
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {accessMembers.map((m) => {
                  const linkedProfile = m.linkedProfileId ? profileMap.get(m.linkedProfileId) : undefined;
                  const canEditLink = isOwner || m.uid === user?.uid;
                  return (
                    <div
                      key={m.uid}
                      className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-sm"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium text-stone-900 dark:text-stone-100">
                            {m.displayName}
                          </span>
                          <span className="text-xs text-stone-500 dark:text-stone-400">
                            · {m.role === 'owner' ? 'Owner' : 'Member'}
                            {m.uid === user?.uid ? ' (you)' : ''}
                          </span>
                        </div>
                        {linkedProfile && (
                          <p className="text-xs text-brand-700 dark:text-gold-300 flex items-center gap-1.5">
                            <Link2 className="w-3 h-3 shrink-0" />
                            <span>Linked to {linkedProfile.name}</span>
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {canEditLink && profiles.length > 0 && (
                          <select
                            aria-label={`Link ${m.displayName} to family member`}
                            disabled={linkingUid === m.uid}
                            value={linkedProfile?.id || ''}
                            onChange={(e) => void handleLinkAccountProfile(m.uid, e.target.value)}
                            className="px-2.5 py-1.5 min-h-[34px] text-xs bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 disabled:opacity-50"
                          >
                            <option value="">Not linked</option>
                            {profiles.map((p) => {
                              const claimedBy = linkedAccountByProfileId.get(p.id);
                              const claimedByOther = Boolean(claimedBy && claimedBy.uid !== m.uid);
                              const disabledOption = !isOwner && claimedByOther;
                              return (
                                <option key={p.id} value={p.id} disabled={disabledOption}>
                                  {p.name}
                                  {claimedByOther && claimedBy
                                    ? ` (linked to ${claimedBy.displayName})`
                                    : ''}
                                </option>
                              );
                            })}
                          </select>
                        )}

                        {isOwner && m.uid !== user?.uid && (
                          <button
                            type="button"
                            onClick={() => {
                              void removeAccessMember(m.uid).catch((err) => {
                                showToast(formatFirestoreUserError(err, 'Could not remove member.'), 'error');
                              });
                            }}
                            className="inline-flex items-center gap-1 text-xs text-rose-700 dark:text-rose-400 hover:underline whitespace-nowrap min-h-[34px] px-2"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {!isOwner && (
                <div className="pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmLeave) setConfirmLeave(true);
                      else {
                        void leaveHousehold().catch((err) => {
                          showToast(formatFirestoreUserError(err, 'Could not leave household.'), 'error');
                        });
                      }
                    }}
                    className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-xl transition-colors ${
                      confirmLeave
                        ? 'bg-rose-600 text-white'
                        : 'text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                    }`}
                  >
                    {confirmLeave ? 'Confirm leave household' : 'Leave this household'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
      </div>

      <div className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-stone-500 dark:text-stone-400 px-0.5">
          Region &amp; bank holidays
        </p>

      {/* Household & Regional Defaults (collapsible accordion) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setRegionalOpen((o) => !o)}
          aria-expanded={regionalOpen}
          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors ${
            regionalOpen ? 'border-b border-[#ECE6D6] dark:border-[#223250]' : ''
          }`}
        >
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
              Household &amp; regional defaults
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
              {[hhName || 'Household', activeRegionLabel, councilName].filter(Boolean).join(' · ')}
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-stone-400 shrink-0 transition-transform ${regionalOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {regionalOpen && (
          <form onSubmit={handleSaveHousehold} className="p-4 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <label htmlFor="set-hh-name" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                  Household name
                </label>
                <input
                  id="set-hh-name"
                  type="text"
                  required
                  maxLength={LIMITS.HOUSEHOLD_NAME_MAX}
                  value={hhName}
                  onChange={(e) => {
                    hhDirtyRef.current = true;
                    setHhName(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="set-region" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                  Default UK bank holiday region
                </label>
                <select
                  id="set-region"
                  value={region}
                  onChange={(e) => {
                    hhDirtyRef.current = true;
                    setRegion(e.target.value as BankHolidayRegion);
                  }}
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                >
                  {BANK_HOLIDAY_REGIONS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="set-council" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                  Local council name
                </label>
                <input
                  id="set-council"
                  type="text"
                  maxLength={LIMITS.COUNCIL_NAME_MAX}
                  value={councilName}
                  onChange={(e) => {
                    hhDirtyRef.current = true;
                    setCouncilName(e.target.value);
                  }}
                  placeholder="Enter local council name"
                  className="w-full px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="set-postcode" className="block text-xs font-medium text-stone-600 dark:text-stone-400">
                  Saved UK postcode
                </label>
                <input
                  id="set-postcode"
                  type="text"
                  maxLength={LIMITS.COUNCIL_POSTCODE_MAX}
                  value={councilPostcode}
                  onChange={(e) => {
                    hhDirtyRef.current = true;
                    setCouncilPostcode(e.target.value.toUpperCase());
                  }}
                  placeholder="Enter postcode"
                  className="w-full px-3 py-2 text-sm font-mono uppercase bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingHousehold}
                className="px-4 py-2 min-h-[38px] text-xs font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                {savingHousehold ? 'Saving...' : 'Save settings'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* UK Bank Holidays (collapsible wrapper) */}
      {bankHolidaysOpen ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-stone-700 dark:text-stone-200">
              UK bank holidays
            </span>
            <button
              type="button"
              onClick={() => setBankHolidaysOpen(false)}
              className="text-xs font-medium text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
            >
              Collapse
            </button>
          </div>
          <BankHolidaysSection onEditEvent={onEditEvent} />
        </div>
      ) : (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setBankHolidaysOpen(true)}
            aria-expanded={false}
            className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
          >
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
                UK bank holidays
              </h3>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                {activeRegionLabel} · Fetch GOV.UK bank holidays &amp; view saved dates
              </p>
            </div>
            <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
          </button>
        </section>
      )}

      {/* Bridgend Bin & Recycling Collection (collapsible wrapper) */}
      {binsOpen ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-stone-700 dark:text-stone-200">
              Bin &amp; recycling collection
            </span>
            <button
              type="button"
              onClick={() => setBinsOpen(false)}
              className="text-xs font-medium text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
            >
              Collapse
            </button>
          </div>
          <BinCollectionSettingsSection />
        </div>
      ) : (
        <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setBinsOpen(true)}
            aria-expanded={false}
            className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors"
          >
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                Bin &amp; recycling collection
              </h3>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                {binSchedule?.address
                  ? `Bridgend · ${binSchedule.address}`
                  : binSettings.propertyId
                    ? `Bridgend property ${binSettings.propertyId} · Recycling weekly, all bins every 2 weeks`
                    : 'Bridgend bin & recycling lookup · Recycling weekly, all bins every 2 weeks'}
              </p>
            </div>
            <ChevronDown className="w-4 h-4 text-stone-400 shrink-0" />
          </button>
        </section>
      )}
      </div>

      <div className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-stone-500 dark:text-stone-400 px-0.5">
          Calendars, display &amp; app
        </p>

      {/* Work Rotas (collapsible accordion) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setRotasOpen((o) => !o)}
          aria-expanded={rotasOpen}
          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors ${
            rotasOpen ? 'border-b border-[#ECE6D6] dark:border-[#223250]' : ''
          }`}
        >
          <div className="min-w-0">
            <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              Work rotas &amp; shift hours
            </h3>
            <p className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
              {workRotas.length === 0
                ? 'No rotas configured yet · Import screenshots & shift defaults'
                : `${workRotas.length} ${workRotas.length === 1 ? 'person' : 'people'} configured`}
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-stone-400 shrink-0 transition-transform ${rotasOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {rotasOpen && (
          <div>
            {onImportWorkRota && (
              <div className="px-4 py-2.5 bg-[#FDFBF5] dark:bg-[#111A2B] border-b border-[#ECE6D6] dark:border-[#223250] flex items-center justify-between gap-3">
                <span className="text-xs text-stone-500 dark:text-stone-400">
                  Import rota screenshots (LD, TW, N, D, DO) or manage default hours.
                </span>
                <button
                  type="button"
                  onClick={() => onImportWorkRota()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 rounded-xl transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Import rota
                </button>
              </div>
            )}

            {workRotas.length === 0 ? (
              <div className="px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FDFBF5]/60 dark:bg-[#111A2B]/60">
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  No work rotas configured yet. Default hours start at LD {DEFAULT_WORK_SHIFT_HOURS.LD.startTime}–{DEFAULT_WORK_SHIFT_HOURS.LD.endTime}, TW {DEFAULT_WORK_SHIFT_HOURS.TW.startTime}–{DEFAULT_WORK_SHIFT_HOURS.TW.endTime}, and N {DEFAULT_WORK_SHIFT_HOURS.N.startTime}–{DEFAULT_WORK_SHIFT_HOURS.N.endTime}.
                </p>
                {onImportWorkRota && (
                  <button
                    type="button"
                    onClick={() => onImportWorkRota()}
                    className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline whitespace-nowrap shrink-0 text-left"
                  >
                    Import first rota
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
                {workRotas.map((cfg) => {
                  const person = profiles.find((p) => p.id === cfg.profileId);
                  const name = person?.name || 'Family member';
                  const dHours = Math.round((cfg.defaultShifts.D.durationMinutes / 60) * 10) / 10;
                  const confirming = confirmClearRotaProfileId === cfg.profileId;
                  const clearing = clearingRotaProfileId === cfg.profileId;
                  return (
                    <div
                      key={cfg.profileId}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <MemberAvatar
                          profile={person}
                          name={name}
                          size="md"
                          className="mt-0.5"
                          ariaHidden
                        />
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                            {name}
                            {cfg.lastUpdatedStamp && (
                              <span className="font-normal text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                                {' · '}Last rota: {cfg.lastUpdatedStamp}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            LD {cfg.defaultShifts.LD.startTime}–{cfg.defaultShifts.LD.endTime}
                            {' · '}TW {cfg.defaultShifts.TW.startTime}–{cfg.defaultShifts.TW.endTime}
                            {' · '}N {cfg.defaultShifts.N.startTime}–{cfg.defaultShifts.N.endTime}
                            {' · '}D {dHours}h
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        {onImportWorkRota && (
                          <button
                            type="button"
                            onClick={() => onImportWorkRota(cfg.profileId)}
                            className="px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                          >
                            Update / edit hours
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={clearing}
                          onClick={() => void handleClearWorkRota(cfg.profileId, name)}
                          className={`px-2.5 py-1.5 text-xs rounded-xl transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                            confirming
                              ? 'bg-rose-600 text-white'
                              : 'text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[#ECE6D6] dark:hover:bg-[#223250]'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {clearing ? 'Clearing…' : confirming ? 'Confirm clear' : 'Clear'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Google Calendar sync */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-brand-700 dark:text-gold-400 shrink-0" />
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
              Google Calendar
            </h3>
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {googleCalendarConnected
              ? 'Connected for this session. Import upcoming Google events or send family plans across with confirmation.'
              : 'Reconnect with Google to import or push events. Access tokens stay in memory for this session only.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {googleCalendarConnected ? (
            <>
              <button
                type="button"
                onClick={() => {
                  clearGoogleCalendarSession();
                  showToast('Disconnected Google Calendar for this session');
                }}
                className="px-3 py-2 text-xs font-medium text-stone-600 dark:text-stone-300 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
              >
                Disconnect
              </button>
              {onOpenGoogleCalendar && (
                <button
                  type="button"
                  onClick={onOpenGoogleCalendar}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 rounded-xl transition-colors whitespace-nowrap"
                >
                  Open Google Calendar sync
                </button>
              )}
            </>
          ) : (
            <GoogleSignInButton
              disabled={connectingGcal}
              label={connectingGcal ? 'Connecting...' : 'Sign in with Google'}
              onClick={async () => {
                setConnectingGcal(true);
                try {
                  const token = await connectGoogleCalendar();
                  if (token && onOpenGoogleCalendar) {
                    onOpenGoogleCalendar();
                  }
                } finally {
                  setConnectingGcal(false);
                }
              }}
            />
          )}
        </div>
      </section>

      {/* Appearance */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
            Appearance
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
            {theme === 'dark' ? 'Midnight navy' : 'Warm ivory'} mode on this device
          </p>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? 'Light mode' : 'Dark mode'}
        </button>
      </section>

      {/* Echo Show 8 & Kitchen tablet display mode (collapsible accordion) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setKitchenOpen((o) => !o)}
            aria-expanded={kitchenOpen}
            className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Monitor className="w-4 h-4 text-gold-600 dark:text-gold-400 shrink-0" />
                <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100 truncate">
                  Echo Show 8 &amp; Kitchen tablet
                </h3>
              </div>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                {autoOpenDisplay ? 'Auto-open enabled · Setup & display link' : 'Full-screen wallboard · Setup & display link'}
              </p>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-stone-400 shrink-0 transition-transform ${kitchenOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {onOpenKitchenDisplay && (
            <button
              type="button"
              onClick={onOpenKitchenDisplay}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              <Monitor className="w-3.5 h-3.5 shrink-0" />
              Open
            </button>
          )}
        </div>

        {kitchenOpen && (
          <div className="px-4 pb-4 pt-3 border-t border-[#ECE6D6] dark:border-[#223250] space-y-3">
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Scanner-free wallboard with dedicated Show 8 and Tablet presets, live UK clock, Today, Month, School, Work, Hospital, Birthdays, and Reminders tabs, plus full touch add, edit, and tick-off actions.
            </p>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoOpenDisplay}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAutoOpenDisplay(next);
                    try {
                      if (next) {
                        localStorage.setItem(AUTO_DISPLAY_STORAGE_KEY, '1');
                      } else {
                        localStorage.removeItem(AUTO_DISPLAY_STORAGE_KEY);
                      }
                    } catch {
                      // ignore storage errors
                    }
                    showToast(
                      next
                        ? 'This device will open straight into Kitchen display mode'
                        : 'Auto-open Kitchen display turned off on this device',
                      'success'
                    );
                  }}
                  className="w-4 h-4 rounded accent-brand-700 dark:accent-gold-400 shrink-0"
                />
                <span className="text-xs sm:text-sm text-stone-800 dark:text-stone-200">
                  Auto-open in Kitchen display mode on this device
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                {(['show8', 'tablet'] as const).map((presetKey) => {
                  const label = presetKey === 'show8' ? 'Show 8 link' : 'Tablet link';
                  const isCopied = copiedDisplayUrl === presetKey;
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={async () => {
                        const displayUrl = `${window.location.origin}${window.location.pathname}?mode=display&preset=${presetKey}`;
                        try {
                          await navigator.clipboard.writeText(displayUrl);
                          setCopiedDisplayUrl(presetKey);
                          showToast(`${presetKey === 'show8' ? 'Show 8' : 'Tablet'} link copied`, 'success');
                          if (copyDisplayTimerRef.current !== null) {
                            window.clearTimeout(copyDisplayTimerRef.current);
                          }
                          copyDisplayTimerRef.current = window.setTimeout(() => {
                            copyDisplayTimerRef.current = null;
                            setCopiedDisplayUrl(null);
                          }, 2200);
                        } catch {
                          showToast(displayUrl, 'default');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors whitespace-nowrap"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Copied {label}
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy {label}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <ol className="text-xs text-stone-600 dark:text-stone-300 bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#ECE6D6] dark:border-[#223250] rounded-xl px-4 py-3 space-y-1 list-decimal list-inside">
              <li>
                On your Echo Show 8, say <span className="font-semibold">“Alexa, open Silk”</span>.
              </li>
              <li>
                Visit the copied <span className="font-mono text-[11px]">?mode=display&amp;preset=show8</span> (or <span className="font-mono text-[11px]">preset=tablet</span>) link and sign in with Google.
              </li>
              <li>
                Bookmark the page in Silk and open <span className="font-semibold">Display → Full screen</span> in the top bar to hide the address bar.
              </li>
            </ol>
          </div>
        )}
      </section>

      {/* Device notifications & schedule briefing */}
      <DeviceNotificationsSection />

      {/* PWA app install prompt for web browsers */}
      {!isNativePlatform() && <PWAInstallSettingsSection />}
      </div>

      <div className="space-y-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-stone-500 dark:text-stone-400 px-0.5">
          About &amp; changelog
        </p>

      {/* About & Release Notes (collapsed by default) */}
      <section className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
        <button
          type="button"
          onClick={() => setChangelogExpanded((v) => !v)}
          aria-expanded={changelogExpanded}
          className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[#FDFBF5] dark:hover:bg-[#1C2A45] transition-colors ${
            changelogExpanded ? 'border-b border-[#ECE6D6] dark:border-[#223250]' : ''
          }`}
        >
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-brand-700 dark:text-gold-400 shrink-0" />
              <h3 className="font-display text-sm sm:text-base font-bold text-stone-900 dark:text-stone-100">
                About &amp; changelog
              </h3>
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              RememberThings v{APP_VERSION} · Updated {CHANGELOG_ENTRIES[0]?.date}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] rounded-xl whitespace-nowrap shrink-0">
            {changelogExpanded ? (
              <>
                Hide
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                History ({CHANGELOG_ENTRIES.length})
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </span>
        </button>

        {changelogExpanded && (
          <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
            {CHANGELOG_ENTRIES.map((entry, idx) => (
              <div key={entry.version} className="px-4 py-3.5 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-display text-sm font-bold text-stone-900 dark:text-stone-100 tabular-nums">
                    v{entry.version}
                  </span>
                  <span className="text-stone-500 dark:text-stone-400 tabular-nums">
                    · {CHANGE_TYPE_LABELS[entry.changeType]} · {entry.date}
                    {idx === 0 ? ' · Current' : ''}
                  </span>
                </div>
                <p className="text-xs font-medium text-stone-800 dark:text-stone-200">
                  {entry.title}
                </p>
                <ul className="space-y-1 text-xs text-stone-600 dark:text-stone-400 list-disc pl-4">
                  {entry.items.map((line, i) => (
                    <li key={i} className="leading-relaxed">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
      </div>
    </div>
  );
}
