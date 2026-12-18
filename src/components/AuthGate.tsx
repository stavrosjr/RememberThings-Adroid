import React, { useState } from 'react';
import { ArrowRight, Check, FileText, LogOut, Moon, Plus, Sun, Trash2 } from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { BANK_HOLIDAY_REGIONS, MEMBER_ROLES } from '../data/categories';
import { formatFirestoreUserError } from '../lib/firebase';
import { LIMITS, type BankHolidayRegion, type MemberColor, type MemberRole } from '../types';
import { MemberAvatar } from './MemberAvatar';

const COLOR_ORDER: MemberColor[] = ['blue', 'emerald', 'rose', 'amber', 'violet', 'cyan', 'orange', 'slate'];

export function AuthGate() {
  const {
    user,
    authReady,
    householdLoading,
    theme,
    toggleTheme,
    signInWithGoogle,
    signOut,
    createHousehold,
    lookupInvite,
    joinHousehold,
  } = useFamily();

  const [signingIn, setSigningIn] = useState(false);
  const [mode, setMode] = useState<'create' | 'join'>('create');

  // Create household state
  const [familyName, setFamilyName] = useState('');
  const [region, setRegion] = useState<BankHolidayRegion>('england-and-wales');
  const [councilQuery, setCouncilQuery] = useState('');
  const [members, setMembers] = useState<Array<{ name: string; role: MemberRole; color: MemberColor }>>([
    { name: user?.displayName?.split(' ')[0] || 'Mum', role: 'parent', color: 'blue' },
  ]);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<MemberRole>('child');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Join household state
  const [inviteCode, setInviteCode] = useState('');
  const [invitePreview, setInvitePreview] = useState<{ code: string; householdName: string } | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);

  React.useEffect(() => {
    if (user?.displayName) {
      const first = user.displayName.split(' ')[0].slice(0, LIMITS.PROFILE_NAME_MAX);
      setMembers((prev) =>
        prev.length === 1 && prev[0].name === 'Mum' ? [{ name: first, role: 'parent', color: 'blue' }] : prev
      );
      setFamilyName((prev) => {
        if (prev) return prev;
        const parts = user.displayName?.trim().split(/\s+/) || [];
        return parts.length > 1 ? `The ${parts[parts.length - 1]} Family` : `${first}'s Household`;
      });
    }
  }, [user]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setFormError('');
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code
          ? String((err as { code?: unknown }).code)
          : '';
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err && (err as { message?: unknown }).message
            ? String((err as { message?: unknown }).message)
            : typeof err === 'string'
              ? err
              : '';
      const detail =
        code && msg && !msg.includes(code)
          ? `${code}: ${msg}`
          : msg || code || 'Sign-in failed. Please try again.';
      setFormError(detail);
    } finally {
      setSigningIn(false);
    }
  };

  const handleAddInitialMember = () => {
    const trimmed = newMemberName.trim();
    if (!trimmed || members.length >= 10) return;
    const nextColor = COLOR_ORDER[members.length % COLOR_ORDER.length];
    setMembers((prev) => [...prev, { name: trimmed.slice(0, LIMITS.PROFILE_NAME_MAX), role: newMemberRole, color: nextColor }]);
    setNewMemberName('');
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const trimmedName = familyName.trim();
    if (!trimmedName) {
      setFormError('Please enter a name for your household.');
      return;
    }
    setSubmitting(true);
    try {
      const trimmedCouncil = councilQuery.trim();
      const looksLikePostcode = /^[A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2}$/i.test(trimmedCouncil);
      const pendingMember = newMemberName.trim()
        ? [
            ...members,
            {
              name: newMemberName.trim().slice(0, LIMITS.PROFILE_NAME_MAX),
              role: newMemberRole,
              color: COLOR_ORDER[members.length % COLOR_ORDER.length],
            },
          ]
        : members;

      await createHousehold({
        name: trimmedName,
        bankHolidayRegion: region,
        councilName: looksLikePostcode ? '' : trimmedCouncil,
        councilPostcode: looksLikePostcode ? trimmedCouncil.toUpperCase() : '',
        initialMembers: pendingMember,
      });
    } catch (err) {
      setFormError(formatFirestoreUserError(err, 'Unable to create household.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckInvite = async () => {
    setFormError('');
    setInvitePreview(null);
    const clean = inviteCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 8) {
      setFormError('Invite codes are at least 8 letters and numbers.');
      return;
    }
    setCheckingInvite(true);
    try {
      const found = await lookupInvite(clean);
      if (!found) {
        setFormError('No household found for that code. Check for typos or ask the owner for a fresh code.');
      } else {
        setInvitePreview({ code: found.code, householdName: found.householdName });
      }
    } catch {
      setFormError('Could not verify that invite code right now.');
    } finally {
      setCheckingInvite(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      await joinHousehold(invitePreview?.code || inviteCode);
    } catch (err) {
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code
          ? String((err as { code?: unknown }).code)
          : '';
      const errMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'string'
            ? err
            : 'Unable to join household.';
      setFormError(errCode && !errMsg.includes(errCode) ? `code: ${errCode} | ${errMsg}` : errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  if (!authReady || (user && householdLoading)) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#FDFBF5] dark:bg-[#0D1422] p-6 pt-safe pb-safe">
        <div className="w-full max-w-sm space-y-3">
          <div className="h-5 w-28 bg-[#ECE6D6] dark:bg-[#223250] rounded-lg animate-pulse" />
          <div className="h-4 w-56 bg-[#ECE6D6] dark:bg-[#1C2A45] rounded-lg animate-pulse" />
          <div className="h-24 w-full bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl animate-pulse" />
        </div>
      </div>
    );
  }

  // Signed-in user without a household yet -> Create or Join flow
  if (user) {
    return (
      <div className="min-h-screen bg-[#FDFBF5] dark:bg-[#0D1422] border-t-[3px] border-t-[#FFCB15] pt-safe pb-safe flex flex-col">
        <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <img
              src="/assets/rememberthings_icon.jpg"
              alt="Remember Things"
              className="w-9 h-9 rounded-xl object-cover shadow-xs ring-1 ring-brand-900/10 dark:ring-gold-400/25"
            />
            <span className="font-display text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-1">
              <span className="text-brand-700 dark:text-gold-400">Remember</span>
              <span className="text-brand-900 dark:text-white">Things</span>
            </span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle colour theme"
              className="p-2 text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-xl transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-6 py-8">
          <div className="w-full max-w-xl bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="space-y-1.5">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Signed in as {user.displayName || user.email}
              </p>
              <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-100">
                Set up your family workspace
              </h1>
              <p className="text-sm text-stone-600 dark:text-stone-400">
                Create a shared household or join an existing one with a partner&apos;s invite code.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F4EFE0] dark:bg-[#1C2A45] rounded-xl border border-[#E6DFCC] dark:border-[#283A5C]">
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setFormError('');
                }}
                className={`py-2 px-3 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'create'
                    ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                Create household
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('join');
                  setFormError('');
                }}
                className={`py-2 px-3 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'join'
                    ? 'bg-white dark:bg-[#152036] text-stone-900 dark:text-stone-100 shadow-xs'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                Join with code
              </button>
            </div>

            {formError && (
              <div className="text-sm text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5 break-words select-all">
                {formError}
              </div>
            )}

            {mode === 'create' ? (
              <form onSubmit={handleCreateSubmit} className="space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor="hh-name" className="block text-sm font-medium text-stone-800 dark:text-stone-200">
                    Household name
                  </label>
                  <input
                    id="hh-name"
                    type="text"
                    required
                    maxLength={LIMITS.HOUSEHOLD_NAME_MAX}
                    value={familyName}
                    onChange={(e) => setFamilyName(e.target.value)}
                    placeholder="Enter household name"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="hh-region" className="block text-sm font-medium text-stone-800 dark:text-stone-200">
                      Bank holiday region
                    </label>
                    <select
                      id="hh-region"
                      value={region}
                      onChange={(e) => setRegion(e.target.value as BankHolidayRegion)}
                      className="w-full px-3 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      {BANK_HOLIDAY_REGIONS.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="hh-council" className="block text-sm font-medium text-stone-800 dark:text-stone-200">
                      Local council or postcode <span className="text-stone-400 font-normal">(optional)</span>
                    </label>
                    <input
                      id="hh-council"
                      type="text"
                      maxLength={LIMITS.COUNCIL_NAME_MAX}
                      value={councilQuery}
                      onChange={(e) => setCouncilQuery(e.target.value)}
                      placeholder="Enter postcode or local council"
                      className="w-full px-3.5 py-2.5 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#ECE6D6] dark:border-[#223250]">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-stone-800 dark:text-stone-200">
                      People to track
                    </span>
                    <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      {members.length} added · editable later
                    </span>
                  </div>

                  <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl overflow-hidden">
                    {members.map((m, idx) => (
                      <div
                        key={`${m.name}_${idx}`}
                        className="flex items-center justify-between px-3 py-2 text-sm bg-[#FDFBF5] dark:bg-[#111A2B]"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <MemberAvatar
                            name={m.name}
                            role={m.role}
                            color={m.color}
                            size="sm"
                            ariaHidden
                          />
                          <span className="font-medium text-stone-900 dark:text-stone-100 truncate">{m.name}</span>
                          <span className="text-xs text-stone-500 dark:text-stone-400">
                            · {MEMBER_ROLES.find((r) => r.id === m.role)?.label}
                          </span>
                        </div>
                        {members.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setMembers((prev) => prev.filter((_, i) => i !== idx))}
                            aria-label={`Remove ${m.name}`}
                            className="p-1 text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={LIMITS.PROFILE_NAME_MAX}
                      value={newMemberName}
                      onChange={(e) => setNewMemberName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddInitialMember();
                        }
                      }}
                      placeholder="Add partner, child, or pet..."
                      className="flex-1 px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                    <select
                      value={newMemberRole}
                      onChange={(e) => setNewMemberRole(e.target.value as MemberRole)}
                      className="px-3 py-2 text-sm bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100"
                    >
                      {MEMBER_ROLES.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddInitialMember}
                      disabled={!newMemberName.trim() || members.length >= 10}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-40 rounded-xl transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Add
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors"
                >
                  {submitting ? 'Creating household...' : 'Create household'}
                  {!submitting && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="invite-code" className="block text-sm font-medium text-stone-800 dark:text-stone-200">
                    Household invite code
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="invite-code"
                      type="text"
                      maxLength={LIMITS.INVITE_CODE_MAX}
                      value={inviteCode}
                      onChange={(e) => {
                        setInviteCode(e.target.value.toUpperCase());
                        setInvitePreview(null);
                      }}
                      placeholder="Enter invite code"
                      className="flex-1 px-3.5 py-2.5 text-sm font-mono tracking-wider uppercase bg-[#FFFDF8] dark:bg-[#111A2B] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                    />
                    <button
                      type="button"
                      onClick={handleCheckInvite}
                      disabled={checkingInvite || inviteCode.trim().length < 8}
                      className="px-4 py-2.5 text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                    >
                      {checkingInvite ? 'Checking...' : 'Check'}
                    </button>
                  </div>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    Ask your partner or household owner to copy the code from Family &amp; Settings.
                  </p>
                </div>

                {invitePreview && (
                  <div className="flex items-center gap-2.5 text-sm text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-xl px-3.5 py-2.5">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>
                      Found household: <strong>{invitePreview.householdName}</strong>
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || inviteCode.trim().length < 8}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors"
                >
                  {submitting ? 'Joining household...' : 'Join household'}
                  {!submitting && <ArrowRight className="w-4 h-4" />}
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  // Signed-out landing / sign-in view — warm inviting editorial family wall calendar feel
  return (
    <div className="min-h-screen bg-[#FDFBF5] dark:bg-[#0D1422] border-t-[3px] border-t-[#FFCB15] pt-safe pb-safe flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-[#E6DFCC] dark:border-[#223250]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <img
            src="/assets/rememberthings_icon.jpg"
            alt="Remember Things"
            className="w-9 h-9 rounded-xl object-cover shadow-xs ring-1 ring-brand-900/10 dark:ring-gold-400/25"
          />
          <span className="font-display text-base sm:text-lg font-extrabold tracking-tight flex items-center gap-1">
            <span className="text-brand-700 dark:text-gold-400">Remember</span>
            <span className="text-brand-900 dark:text-white">Things</span>
          </span>
        </div>
        <nav className="hidden md:flex items-center gap-6 text-sm text-stone-600 dark:text-stone-400">
          <span className="whitespace-nowrap shrink-0">Shared Calendar</span>
          <span className="whitespace-nowrap shrink-0">School &amp; Term Dates</span>
          <span className="whitespace-nowrap shrink-0">Letter Scanner</span>
          <span className="whitespace-nowrap shrink-0">Birthdays &amp; Notes</span>
        </nav>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle colour theme"
            className="p-2 text-stone-600 dark:text-stone-300 hover:bg-[#ECE6D6] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="px-4 py-2 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-6 space-y-6">
          <h1 className="font-display text-4xl sm:text-5xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50 leading-[1.1] max-w-xl">
            A warm, shared calendar for real family life.
          </h1>
          <p className="text-base text-stone-600 dark:text-stone-400 leading-relaxed max-w-lg">
            Keep school dates, hospital appointments, sports clubs, birthdays, and renewals in one place — with official UK council holiday lookup and instant hospital letter scanning.
          </p>

          {formError && (
            <div className="text-sm text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5 max-w-md">
              {formError}
            </div>
          )}

          <div className="pt-1 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="inline-flex items-center gap-3 px-5 py-3 text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.38-1.42 4.05-5.27 4.05-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 3.9 14.69 3 12.17 3 7.1 3 3 7.1 3 12.28s4.1 9.28 9.17 9.28c5.29 0 8.8-3.72 8.8-8.96 0-.6-.07-1.06-.15-1.5Z"
                />
              </svg>
              {signingIn ? 'Opening Google sign-in...' : 'Continue with Google'}
            </button>
            <span className="text-xs text-stone-500 dark:text-stone-400">
              Syncs live across household devices
            </span>
          </div>

          <div className="pt-6 border-t border-[#E6DFCC] dark:border-[#223250] grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-sm text-stone-700 dark:text-stone-300">
            <div>Scan &amp; save hospital letters (photo or PDF)</div>
            <div>Direct GOV.UK local council holiday lookup</div>
            <div>Official UK bank holidays by region</div>
            <div>Inline prep checklists for clinics &amp; sport</div>
            <div>Annual birthday age countdowns</div>
            <div>Private household invite-code sharing</div>
          </div>
        </div>

        {/* Brand showcase + planner preview */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-2xl overflow-hidden bg-[#FFCB15] border border-brand-900/10 dark:border-gold-400/30 shadow-xs">
            <img
              src="/assets/rememberthings_logo.jpg"
              alt="Remember Things family diary logo"
              className="w-full max-h-44 object-contain mx-auto py-3 px-6"
            />
          </div>
          <div className="bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#ECE6D6] dark:border-[#223250] bg-[#F9F5E8] dark:bg-[#1C2A45] flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
              <span className="font-display font-bold text-stone-900 dark:text-stone-100">
                October 2026 · Family week
              </span>
              <span className="tabular-nums">England &amp; Wales</span>
            </div>

            <div className="divide-y divide-[#ECE6D6] dark:divide-[#223250]">
              <div className="px-5 py-3.5 flex items-start justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                    Paediatric Eye Clinic Follow-Up
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    <span className="text-rose-800 dark:text-rose-300 font-medium">Health</span> · Leo · St Thomas&apos; Dept 2 · Ref UBRN-4821
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="block text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap">
                    Tue · 10:15
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-800 dark:text-brand-300">
                    <FileText className="w-3 h-3" />
                    Letter saved
                  </span>
                </div>
              </div>

              <div className="px-5 py-3.5 flex items-start justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                    School Inset Day (Staff Training)
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    <span className="text-orange-800 dark:text-orange-300 font-medium">Inset</span> · Maya, Leo · Childcare needed
                  </p>
                </div>
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap shrink-0">
                  Fri · All day
                </span>
              </div>

              <div className="px-5 py-3.5 flex items-start justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                    Under-10 Football Away Match
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    <span className="text-emerald-800 dark:text-emerald-300 font-medium">Sports</span> · Maya · Meadow Park Pitch 3 · Weekly
                  </p>
                </div>
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap shrink-0">
                  Sat · 09:30
                </span>
              </div>

              <div className="px-5 py-3.5 bg-amber-50/75 dark:bg-amber-950/25 flex items-start justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                    Autumn Half Term
                  </p>
                  <p className="text-xs text-stone-600 dark:text-stone-400">
                    <span className="text-amber-800 dark:text-amber-300 font-medium">School Holiday</span> · Official council page
                  </p>
                </div>
                <span className="text-xs font-medium text-stone-700 dark:text-stone-300 tabular-nums whitespace-nowrap shrink-0">
                  26–30 Oct
                </span>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[#ECE6D6] dark:border-[#223250] bg-[#FDFBF5] dark:bg-[#111A2B] flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
              <span>Example family calendar before sign-in</span>
              <span className="tabular-nums">Synced archive</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
