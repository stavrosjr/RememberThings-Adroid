# Changelog Archive

Archived release history moved from `src/data/changelog.ts`. The latest 10 releases are maintained in `src/data/changelog.ts`.

## v1.36.0 — 27 Dec 2026 (Feature update)

- Added a Private list switch to To-Do lists (stored as `p: 1` in existing list metadata JSON with no schema changes) and an eye-off icon on private list pills so Show Hub can exclude private lists and their cards.

## v1.35.0 — 24 Dec 2026 (Feature update)

- Added a dedicated To-Do bottom-bar tab with colour-coded multi-list Keep-style checklists and notes (offline-first, no schema changes), and moved Reminders to a Calendar button plus a More menu tile.
- Removed the Kitchen Display / Echo Show wallboard view, its sub-panels, wake-lock hook, navigation links, and settings setup section.

## v1.34.0 — 23 Dec 2026 (Feature update)

- Added UK clock change occasions (`Clocks go forward (BST)` and `Clocks go back (GMT)`) plus Saturday evening heads-ups with matching 2px outline clock icons, automatic Firestore occasion syncing, and existing occasion notification handling.

## v1.33.7 — 23 Dec 2026 (Fix & polish)

- Synced computed UK occasions (including St David's Day for Wales) into household Firestore events under category `occasion` for companion apps while preventing duplicate UI entries.

## v1.33.6 — 23 Dec 2026 (Fix & polish)

- Refined all 11 UK occasion custom SVGs into a clean 2px outline style matching the app iconography with occasion-appropriate stroke colours.

## v1.33.5 — 23 Dec 2026 (Fix & polish)

- Replaced generic occasion icons with custom SVGs for all UK occasions, including a pancake stack, Mother's Day bouquet, and Welsh flag for St David's Day.

## v1.33.4 — 23 Dec 2026 (Fix & polish)

- Added dynamic UK annual occasions and St David's Day (for Wales regions) to Calendar day cells, the selected day panel, and My Day's Today and 14-day upcoming cards.

## v1.33.2 — 21 Dec 2026 (Fix & polish)

**Rename birthday event selector to Occasion**

- Renamed the Birthday event category selector to Occasion (`occasion`) with full backwards compatibility for existing `birthday` records across the app and `firestore.rules`.

## v1.33.1 — 21 Dec 2026 (Fix & polish)

**Fix permission errors when adding birthdays, events & reminders**

- Removed client-only `id` fields from new Firestore event, holiday batch, work shift, and reminder payloads so security rules accept them, and formatted quick-add birthday errors cleanly without raw JSON overflow.

## v1.33.0 — 21 Dec 2026 (Feature update)

**Cached fallback mode & Firestore read/write optimization**

- Added local IndexedDB snapshot caching for profiles, events, reminders, timetables, work rotas, bin schedules, and hospital letter details (omitting heavy scan images) so the app stays usable when daily Firestore quota is exhausted, plus local mutation queuing with a quiet cached-mode banner and Retry sync button, and Firestore read/write reductions across startup, listeners, and letter loading.

## v1.32.0 — 20 Dec 2026 (Feature update)

**Private events hidden from Show & Display modes**

- Added a Private event toggle (`isPrivate`) in the event editor and Firestore rules so private events stay visible in the main household app while being excluded from Display mode and external companion Show apps, plus a quick Private visibility toggle in Calendar.

## v1.31.0 — 19 Dec 2026 (Feature update)

**Firestore query optimization, pagination, and security rules hardening**

- Bounded subcollection listeners, added cursor pagination for saved letters and event expansion, batched related household/join/timetable/bin writes, added composite indexes (`firestore.indexes.json`), and hardened `firestore.rules` with strict membership isolation and field validation.

## v1.30.1 — 19 Dec 2026 (Fix & polish)

**Spanning holiday bars in Display mode Month view**

- Matched Display mode Month view to phone mode so multi-day holidays render as continuous spanning bars across week rows instead of repeating on each day, while keeping single-day inset and bank holidays inside their day cells below the bar.

## v1.30.0 — 19 Dec 2026 (Feature update)

**My Day parity & smart tab navigation for Show 8 and Tablet**

- Brought phone My Day improvements to Kitchen Display: date-anchored Next 7 days with colour accent bars, school holidays hidden on weekends and Next 7 days (keeping INSET), Bridgend bin/recycling icons with duplicate reminder suppression, collapsible Today's lessons with holiday/INSET dimming, concise Next hospital visit card (all letter links hidden), and tap-to-jump routing straight to the matching Display tab.

## v1.29.0 — 18 Dec 2026 (Feature update)

**Show 8 & Tablet Display modes with scanner-free tabs**

- Upgraded Kitchen Display with separate Echo Show 8 and Tablet presets (`?mode=display&preset=show8` / `preset=tablet`), compact side rail on landscape and bottom nav on portrait, dedicated tabs for Today, Month, School, Work, Hospital, Birthdays, and Reminders, streamlined single-row header with Add and Display controls popovers, and zero scanning triggers (including inside the Event editor when opened from Display mode).

## v1.24.3 — 18 Dec 2026 (Fix & polish)

**Plain descriptive form placeholders across the app**

- Replaced sample names, addresses, property IDs, and dummy examples in form placeholders and validation hints with plain labels while keeping saved household bin settings in Firestore.

## v1.24.2 — 18 Dec 2026 (Fix & polish)

**Fix duplicate bin collection date during bank-holiday shifted weeks**

- Fixed weekly recycling projection to reuse any portal-confirmed bank-holiday shift in the same week (preventing an extra Friday collection alongside a shifted Sunday collection) and trimmed the Settings preview to the next 4 collections.

## v1.24.1 — 18 Dec 2026 (Fix & polish)

**Resilient Bridgend bin lookup fallback & clearer offline diagnostics**

- Added automatic GET fallback retry and non-sticky transient client diagnostics for Bridgend bin lookups so temporary server restarts do not lock an offline error state.

## v1.24.0 — 18 Dec 2026 (Feature update)

**Bridgend bin & recycling lookup with Calendar and 7-day bin icons**

- Added Bridgend portal rubbish and recycling lookup (default property 100100490265 plus postcode/house search), offline Firestore/local caching, reminders, notifications, and bin icons on Calendar and 7-day views.

## v1.23.2 — 18 Dec 2026 (Fix & polish)

**My Day cleanup, birthday calendar routing & 7-day smart navigation**

- Removed the unused Everyone dropdown pill from the My Day header and routed the top birthday quick reminder directly to that date on the Calendar.
- Connected 7-day box items, lessons, PE kit, and Food Tech ingredient actions to jump straight to Calendar, School Timetable (syncing child, day, and Week A/B rotation), or Work shifts with temporary highlight indicators.

## v1.23.1 — 17 Dec 2026 (Fix & polish)

**Focus daily briefing notification on main events, birthdays & school gear**

- Filtered daily schedule notifications to focus on main events, birthdays, school items to remember (PE kit, swimming gear, Food Tech ingredients), and tasks, omitting classroom period-by-period timetables.

## v1.23.0 — 17 Dec 2026 (Feature update)

**Persistent daily schedule notifications & timed reminders**

- Added an ongoing daily schedule briefing notification for Android and Web PWA displaying a compact chronological timeline of today's events, school lessons, and tasks directly in the device notification shade.
- Introduced dual notification channels on native Android (low-noise silent channel for ongoing daily briefings and high-importance sound/vibration channel for timed appointment alerts).
- Added daily briefing preview testing and notification controls in Settings with support for both Android native and Web browser environments.

## v1.22.12 — 17 Dec 2026 (Fix & polish)

**Fix edge-to-edge safe-area and mobile/tablet screen clipping**

- Combined Android Capacitor SystemBars CSS inset variables with env() safe-area insets and updated toolbars, navigation, full-screen views, and modal sheets so controls stay unclipped across phones, tablets, and edge-to-edge displays.

## v1.22.11 — 17 Dec 2026 (Fix & polish)

**Restore live sync and invite joining for legacy households workspaces**

- Supported both /families and legacy /households workspace collections in startup resolution, invite joining, real-time listeners, and Firestore access rules.

## v1.22.10 — 17 Dec 2026 (Fix & polish)

**Surface exact family read error vs missing document during invite join**

- Checked families/{householdId} directly from server without swallowing read errors and added inviteCode query fallback when an invite pointer is stale.

## v1.22.9 — 17 Dec 2026 (Fix & polish)

**Create access record before memberUids update and harden family update rules**

- Sequenced access record creation via invite proof ahead of memberUids update, guarded email_verified token lookups and untouched memberEmails checks in Firestore rules, and redeployed rules.

## v1.22.8 — 17 Dec 2026 (Fix & polish)

**Remove duplicate Firestore rules helpers and redeploy rules**

- Removed duplicate helper function definitions in firestore.rules and redeployed rules to Firestore while keeping join step diagnostics active for verification.

## v1.22.7 — 17 Dec 2026 (Fix & polish)

**Add step-by-step join household error diagnostics**

- Split joinHousehold into individually reported Step 1/2/3 writes and surfaced the exact failing step, error code, and message in AuthGate.

## v1.22.6 — 17 Dec 2026 (Fix & polish)

**Fix permission denied error when joining a household by invite code**

- Sequenced family membership updates ahead of access record creation and updated Firestore rules to verify invite proof and nullable memberEmails.

## v1.22.5 — 16 Dec 2026 (Fix & polish)

**Allow memberEmails self-append in Firestore family join rules**

- Updated Firestore security rules so joining a household by invite code can append the user email to memberEmails alongside memberUids.

## v1.22.4 — 16 Dec 2026 (Fix & polish)

**Fix household startup permission errors before access link completes**

- Gated subcollection listeners until server household membership and access documents are verified/linked, and split joinHousehold email sync from the initial memberUids batch.

## v1.22.3 — 16 Dec 2026 (Fix & polish)

**Fix Android APK Google Sign-In scopes error**

- Removed redundant default scopes and skipped auth-only authorization on native Google login, and implemented ModifiedMainActivityForSocialLoginPlugin in MainActivity.java.

## v1.22.2 — 16 Dec 2026 (Fix & polish)

**Auto-match existing family households by UID or member email on sign-in**

- Added optional sign-in email on family profiles, maintained lowercased memberEmails on households, and automatically matched and linked users by UID or email on login.

## v1.22.1 — 16 Dec 2026 (Fix & polish)

**Fix Google Sign-In scopes, native Android login, and auth error details**

- Separated basic Google Sign-In scopes from Google Calendar scopes, bridged native Android Sign-In via Capacitor Social Login, added web popup-blocked redirect fallback, and surfaced real auth error codes/messages.

## v1.22.0 — 16 Dec 2026 (Feature update)

**Native Android app container, local reminders, and offline caching**

- Wrapped RememberThings in a Capacitor native Android container with native Google Sign-In, native camera capture, on-device reminder notifications, offline bank-holiday/council caching, and edge-to-edge safe-area support.

## v1.21.3 — 15 Dec 2026 (Fix & polish)

**Verify household membership on startup and sync access/memberUids**

- Verified family membership and synced memberUids/access docs when resolving cached household pointers, and added email-verified member checks to Firestore rules.

## v1.21.2 — 15 Dec 2026 (Fix & polish)

**Fix household permissions, auto-load on sign-in, and familyLists sync**

- Fixed Firestore family permissions and auto-loaded existing households on sign-in by ownerUid, memberUids, or members, while restoring shared familyLists sync.

## v1.21.1 — 14 Dec 2026 (Fix & polish)

**Custom member colours and school ingredient list import**

- Added full custom colour picker and hex support across family members and pets, and enabled importing food lesson ingredients directly into CinnaNone family shopping lists and My Day prep checklists.

## v1.21.0 — 14 Dec 2026 (Feature update)

**Link Google sign-ins to family members in Settings**

- Added owner-or-self account-to-member pairing in Family & settings so connected Google accounts can be linked to family member profiles with clear Settings badges.

## v1.20.2 — 14 Dec 2026 (Fix & polish)

**Smart scan compression & full lazy view splitting**

- Capped document/letter scans at 1280px (0.8 JPEG quality) and dense timetable/work rota uploads at 1600px (0.82 JPEG quality), and removed the static KitchenDisplayView key import so all heavy views and scanners split cleanly.

## v1.20.1 — 14 Dec 2026 (Fix & polish)

**Lazy modal startup deferral & Gemini extraction token limits**

- Deferred lazy modal chunks (LetterScannerModal, TimetableImportModal, WorkRotaImportModal, GoogleCalendarModal) until opened with lightweight Suspense spinners, and tightened Gemini extraction output limits and JSON-only prompt rules.

## v1.20.0 — 14 Dec 2026 (Feature update)

**Native browser hooks: PWA hardware back button navigation & Kitchen Display screen wake lock**

- Added useBackNavigation to dismiss open modals, letter scanners, timetable imports, and sheets on device back button press instead of exiting the PWA.
- Added useWakeLock to keep the Kitchen Display screen awake while active with automatic re-arming on visibility change.

## v1.19.2 — 13 Dec 2026 (Fix & polish)

**My Day view layout updates: removed top filter bar, cleaned 7-day list, and selective right avatars**

- Removed top person filter bar and defaulted My Day view to show Everyone.
- Kept 7-day split layout clean with category dots and School/Food icons and zero circular avatar badges inside the 7-day list.
- Displayed coloured circular initial avatar badges on the right side of Today event rows and the Next hospital visit card only.

## v1.19.1 — 13 Dec 2026 (Fix & polish)

**Calm controls across School and secondary tabs (fewer pills)**

- Replaced School timetable child pills and prominent Import SIMS button with a compact child dropdown and understated outline button, and moved Update term dates into the Term Dates tab.
- Swapped person/group pill rows across Work, Hospital, and Birthdays for compact dropdowns and underline tabs, and refined pill buttons across Reminders and Settings.

## v1.19.0 — 13 Dec 2026 (Feature update)

**Compact headers, pill filters, and expandable accordions across all screens**

- Updated Calendar week view (mobile day accordions), Reminders (Due soon vs expandable Later section & collapsible pet presets), and Quick Reminder modal (wrapping pills).
- Compacted Hospital (expandable People filter chip & horizontal mobile letter rows), Work (collapsible weekly schedule), and Birthdays (expandable Next 30 days spotlight & pill filters).
- Refactored School tabs/child switchers to compact pills and converted Settings cards (Members form, Share, Regional defaults, Bank holidays, Work rotas, Kitchen display) into summary-header accordions.

## v1.18.0 — 13 Dec 2026 (Feature update)

**Compact screens overhaul matching mockups with expandable accordions and inline headers**

- Rebuilt Add Event modal matching mockup design with wrapping rounded pills, single-line date with toggleable end date, compact times, and preparation checklist.
- Refactored My Day into a unified inline header with date navigation, dark-navy selected 7-day pill strip, and expandable 7-day upcoming accordion.
- Compacted whitespace across all screen headers with expandable mobile reminder rails and tight inline toolbars without losing any features or bottom tabs.

## v1.17.0 — 13 Dec 2026 (Feature update)

**Timetable All-Kids default, event sub-options for Other, and compact header birthdays**

- Defaulted School Timetables to All Kids side-by-side view whenever two or more children have timetables saved.
- Added sub-options and custom labels when selecting the Other category in event creation, with contextual tags displayed across calendar and planner views.
- Moved next birthday into the top header whitespace with a compact one-line chip, removing the bulky bottom card and tightening vertical spacing for a streamlined mobile view.

## v1.16.6 — 12 Dec 2026 (Fix & polish)

**Comprehensive timetable update rules & lesson schema validation overhaul**

- Resolved brittle update checks by unifying affected timetable fields into a comprehensive allowed set rather than mutually exclusive action branches.
- Relaxed strict key and string-length bounds on individual timetable lessons and catering ingredients so modifications and legacy slot maps save without permission errors.

## v1.16.5 — 12 Dec 2026 (Fix & polish)

**Harden Firestore update permissions across household records**

- Removed strict creation metadata equality checks on document updates in Firestore security rules to ensure seamless saving across all timetables, events, reminders, and letters.

## v1.16.4 — 12 Dec 2026 (Fix & polish)

**Fix school timetable ingredient save permission error**

- Updated Firestore security rules for timetable lessons and ingredients by date to allow seamless saving of culinary/catering lesson ingredients.

## v1.16.3 — 12 Dec 2026 (Fix & polish)

**Codebase audit, dead code cleanup & strict TypeScript hygiene**

- Removed orphaned dead utility helpers and unused imports across document scanners, letter utilities, and timetable processors.
- Ensured strict TypeScript compliance with zero implicit any leaks or unused variable warnings.

## v1.16.2 — 12 Dec 2026 (Fix & polish)

**Runtime performance isolation & production resilience hardening**

- Isolated the 15-second Kitchen Display clock tick and memoised timetable/school day-off lookups across Kitchen Display, My Day, Reminders, and School Timetable so background ticks and unrelated updates avoid re-rendering entire boards.
- Added scoped recovery boundaries around individual tabs, Kitchen Display, and modals so an unexpected component error can be retried or closed without white-screening the whole app.
- Added bounded request timeouts, instant offline fallback detection, safe file-size and iCalendar (.ics) date validation, and inline retry actions across bank holiday, council lookup, Google Calendar, and screenshot scanners.
- Improved mobile and PWA ergonomics with dynamic viewport modal sizing (dvh), safe-area padding for toasts and offline banners, and offline bank-holiday caching.

## v1.16.1 — 12 Dec 2026 (Fix & polish)

**Timetable save fix, reliability audit fixes & speed improvements**

- Deployed updated household timetable permissions and safe field-size clamping so saving scanned or edited school timetables works reliably with clear error messages if a save ever fails.
- Fixed async race conditions, webcam/scanner abort and timer leaks on close, work rota undo edge cases, overnight Google Calendar/ICS event exports, and modal back-history sync.
- Isolated toast notifications from main calendar/planner state, added date-indexed lookup maps and single-pass week expansion, and moved large screenshot drag updates onto animation frames to cut unnecessary re-renders and memory overhead.

## v1.16.0 — 12 Dec 2026 (Feature update)

**Archive non-appointment hospital letters & order by letter date**

- Added an Archive other letter mode in the hospital scanner (and quick Archive letter actions in Hospital) so clinic summaries, test and scan results, referral letters, and discharge notes can be scanned and saved straight to your household records without creating calendar appointments.
- Upgraded AI and offline letter reading to automatically extract the printed Date of letter and Letter type separately from appointment dates, with quick patient chips and full review editing before saving.
- Ordered all saved hospital records strictly by the printed date of the letter (with a Newest first / Oldest first toggle and matching Previous / Next letter browsing), never by scan order, alongside filters for All letters, Appointments, and Clinic & results.
- Added inline Edit details directly inside any saved letter view so you can update the letter date, type, patient, hospital, reference number, or notes at any time and immediately re-sort your records.

## v1.15.0 — 11 Dec 2026 (Feature update)

**Daily PE kit grouping, month-date timetable matching & partial-week fill**

- Grouped all PE kit reminders and school timetable PE lessons on the same day into one combined row listing every child’s name together across My Day, Calendar (Month, Week, Selected Day, and Agenda), and Kitchen Display, with one-tap sequential completion when reminders exist.
- Upgraded timetable screenshot, offline OCR, and pasted-text date matching so printed month dates without a year (such as 14 Dec, Mon 14, or 14/12) automatically resolve to the right weekday and Week A/B cycle.
- Added partial-day timetable merge options (Update imported days only, Fill missing days only, Add & merge, Replace imported weeks, and Replace all) alongside a live Week A/B Mon–Fri coverage strip during review and a Missing days quick-fill prompt in School → Timetable.
- Improved Work rota scanning reliability with extended 50s server processing headroom, reference-date awareness, and cleaner mobile select wrapping.

## v1.14.1 — 11 Dec 2026 (Fix & polish)

**Restored classic timetable import & AI-first work rota reading**

- Restored the clean v1.12.0-style School → Timetable screenshot scanner and review flow without forced room-filling alerts or bulk-room clutter, while keeping date-to-day matching, holiday-week pausing, and date-specific Food Tech ingredients.
- Fixed timetable weekday detection so a shared week header date no longer collapses Tuesday–Friday lessons into Monday, and updated offline OCR contrast so pastel lesson cells and wrapped multi-line subject names stay intact.
- Restored smart AI scanning first on Work rota imports with seamless automatic offline backup fallback if the AI reader is unavailable or busy.
- Updated the server Gemini lite fallback model alias to ensure reliable scan recovery during busy periods.

## v1.14.0 — 11 Dec 2026 (Feature update)

**Hospital tab restored, date-only ingredients, dropdown fix & SIMS day detection**

- Restored all 6 tabs in the mobile bottom navigation bar (My Day, Calendar, Reminders, School, Hospital, More) so Hospital appointments and saved letters are one tap away again.
- Fixed mobile dropdown positioning for the household filter, quick-add menu, and account menu so popovers stay clamped safely inside the viewport instead of clipping off the left edge.
- Made Catering / Food Tech ingredients strictly date-specific: add or edit ingredients directly inside the selected date panel in Calendar (or for an explicit date in School → Timetable), with past dates hidden automatically and zero stray ingredient badges shown on days without saved items.
- Improved SIMS Parent & 2-week rotating timetable reading: offline OCR now masks out the dark sidebar icon rail, flips pale text inside green Today / weekday headers cleanly, repairs OCR weekday/month errors so Tuesday–Friday lessons no longer collapse into Monday, and surfaces clearer Smart AI diagnostics.

## v1.13.0 — 8 Dec 2026 (Feature update)

**Shareable child timetable links, SIMS date-to-day matching & inline rooms**

- Added per-child timetable sharing under School → Timetable: generate a private, unguessable read-only link (?timetable=...) for a child with no login required, optional Hide teacher names and Hide school name toggles, live auto-sync when lessons or Week A/B change, native share sheet support, in-app preview, instant link rotation or revocation, and one-tap WhatsApp plain-text copy for today or the full week.
- Upgraded the SIMS ID / SIMS Parent screenshot scanner to read printed calendar dates (such as Today · 5th October 2026 or Tomorrow · 21st September 2026) and deterministically compute the true weekday and 2-week A/B parity in server code, deduplicate overlapping screenshots in the same batch, handle room | teacher formatting (including blank rooms like | Miss K McColl), ignore parent greeting headers and WhatsApp chat chrome, and show a Matched dates summary during review.
- Displayed room labels directly beside each subject name across School → Timetable (mobile rows, full-week list, desktop 5-column grid, and All kids view), the child’s shared read-only page, plain-text exports, and the My Day Today’s lessons card—formatting short codes cleanly (e.g. Science · Room 46) without doubling named spaces (e.g. English · Main staff room).

## v1.12.0 — 8 Dec 2026 (Feature update)

**Per-child school lesson timetables & SIMS ID screenshot import**

- Added a dedicated Lesson timetables tab inside School where each timetable is linked to a child profile and labelled with their name, colour initial avatar, optional year/class label, and school name—plus an All kids day view to compare multiple children side by side.
- Added a SIMS ID screenshot importer that reads 1–5 screenshots from SIMS ID or the SIMS Parent app (extracting subject, time, period, room, and teacher), includes full inline review and editing, supports replacing a single week or merging, and never stores raw screenshots afterwards.
- Supports both 1-week and 2-week rotating cycles (Week A/B or Week 1/2) per child, with a one-tap week flip button, optional pausing of the rotation during saved school holidays, manual lesson add/edit/delete, and one-tap recurring kit reminders for PE, swimming, forest school, dance, and food tech.
- Added a compact, collapsible Today’s lessons card on My Day (collapsed by default) showing each child’s name, avatar, active week, and lessons—automatically hidden on weekends, UK bank holidays, saved school holidays, and per-child inset days.

## v1.11.1 — 8 Dec 2026 (Fix & polish)

**Clearer plain-English My Day summary & tappable date picker**

- Replaced the boxed My Day summary strip with a calm, unboxed plain-English summary line that separates today from the rest of the week, reflects the active household member filter, and surfaces clickable upcoming milestones with clear wording (e.g. inset day, school holiday, bank holiday, or hospital visit) ordered soonest-first.
- Removed the unlabelled calendar dropdown icon beside Everyone—tap the date heading right underneath My Day to open or close the inline month picker.
- Removed the repeated full date heading on the focused day card (now shows a clean relative title like Today, Tomorrow, or Thu 10 Dec) and hid the stray dot inside the active 7-day strip tile when a day has no items.

## v1.11.0 — 8 Dec 2026 (Feature update)

**Phone margin fix, 6-tab bottom bar, reworked More sheet & compact mobile layouts**

- Fixed the safe-area padding cascade bug that pushed portrait phone layouts flush against the screen edges; phones now keep guaranteed 16px horizontal gutters (24px on tablets/desktops) while still clearing landscape hardware notches.
- Expanded the mobile bottom bar to all 6 primary tabs (My Day, Calendar, Reminders, School, Hospital, More) with crisp active indicators and a live due-today counter on Reminders.
- Reworked the mobile More menu into a compact 2-column icon tile bottom sheet with drag-handle chrome, live counts (upcoming birthdays, profiles, Google Calendar status), quick Kitchen display & theme tiles, and a separated Sign out footer.
- Added a global top-right + Add quick menu (New event, New reminder, Scan letter, Add birthday) plus a lightweight Quick Reminder modal with child assignment, repeat picker, and UK school holiday/inset-day auto-skip from any screen.
- Streamlined vertical spacing and headers across My Day (slim single-row mobile summary strip, inline people filter, tighter 7-day tap strip), Calendar (2-row mobile toolbar), Reminders, Hospital, School, Birthdays, and Family & settings so more content fits comfortably above the fold.

## v1.10.0 — 8 Dec 2026 (Feature update)

**Full-height scan camera, tablet landscape mode & Echo Show 8 Kitchen Display**

- Upgraded the hospital letter camera viewfinder to use the full available screen height with an uncropped preview and exact yellow corner brackets showing the true captured area, plus a side control rail in short landscape orientations.
- Optimised tablet and landscape layouts (768px–1280px and short screens) with compact single-row navigation, earlier two-column splits on My Day and Calendar, safe-area inset padding, and portrait/landscape PWA manifest support.
- Added a dedicated Kitchen Display wallboard mode designed for Amazon Echo Show 8 (Silk browser) and docked tablets, featuring a live UK clock, automatic midnight date rollover, switchable Today & Week and Month boards, large across-the-room text mode, auto night theme (21:00–07:00), full-screen toggle, keep-awake support, one-tap reminder check-offs with inline child names, and quick event adding.
- Added an Echo Show 8 & Kitchen tablet setup card in Family & settings with a per-device auto-open toggle, copyable ?mode=display link, and quick Amazon Silk setup steps.
- Added an automatic full-page Google sign-in fallback when popups are blocked in top-level browsers such as Amazon Silk on Echo Show.

## v1.9.1 — 8 Dec 2026 (Fix & polish)

**Hospital letter photo scan reliability & Adjust scan fix**

- Added per-attempt timeout protection, backoff retries, and automatic model fallback for transient errors on /api/scan-letter, eliminating unnecessary HTTP 502 errors during busy periods.
- Validated photo and PDF file signatures before reading and improved error notices (including clearer guidance for unreadable crops, busy quota, or API key configuration) without logging letter content.
- Locked the Adjust scan 4-corner overlay tightly to the exact rendered photo box so corner handles stay accurate on tall portrait phone photos and after rotation, with smoother mobile touch dragging.
- Fixed Adjust scan so applying edits automatically re-scans if an earlier read failed, added an Apply & re-read option for already-read letters, prevented double-filtering when reopening a compressed mobile preview, and added a one-tap Retry reading button on scan notices.

## v1.9.0 — 8 Dec 2026 (Feature update)

**New Remember Things logo, navy & yellow theme & holiday-aware school reminders**

- Refreshed the app with the new RT Remember Things logo, matching home-screen/PWA icons, and a deep navy and sunflower yellow colour scheme across light and dark modes.
- Made school reminders automatically account for UK public bank holidays, saved school holidays, and inset days (including child-specific inset days), with a live notice, one-tap move to the next term-time date, default-on auto-skip when saving, and automatic holiday skipping when ticking off repeating reminders.
- Added quick Skip to next term-time date actions on existing school checklist reminders that fall on a holiday or inset day, plus quiet Off school notes in My Day and Remember.
- Displayed assigned child and household member names inline right beside reminder titles across My Day, Calendar (Month, Day, Week, and Agenda), School, and Remember so duplicate items like PE Kit are easy to tell apart.
- Resolved background preview WebSocket errors during development.

## v1.8.1 — 7 Dec 2026 (Fix & polish)

**Recurring school kit reminders & child-only school selectors**

- Added full repeat scheduling (presets, custom intervals, specific weekdays, and stop rules) to the School tab’s kit, uniform & quick reminders form, with Weekly pre-selected for Pack PE kit and Pack swimming bag.
- Filtered the School tab’s child pickers and top child filter dropdown to show only children rather than parents, pets, or extended family, while keeping + Add child always accessible.
- Added inline editing and subtle repeat summaries on school checklist rows and recurring school events, plus a clear Due date label for mobile browsers.

## v1.8.0 — 7 Dec 2026 (Feature update)

**Installable app (PWA) & custom recurring events and reminders**

- Made RememberThings installable to your phone, tablet, or desktop home screen with full-screen standalone mode, app icons, offline asset caching, and a quiet offline banner.
- Added a permanent Install app card in Settings plus a dismissible install prompt banner (including step-by-step Safari instructions on iPhone and iPad).
- Expanded repeat rules for calendar events with Every day and Custom intervals (every N days, weeks, months, or years), specific weekday toggles (e.g. Mon & Thu), and optional automatic stops (never, on a date, or after N times).
- Added repeating schedules to both household and pet reminders — ticking off a recurring reminder automatically moves its due date to the next cycle and finishes once a stop date or repeat count is reached.
- Pre-filled helpful UK repeat cadences on pet quick-add presets (flea & worming every 4 weeks, grooming every 6 weeks, vaccinations/check-ups/insurance yearly) and upgraded .ics exports with full RFC 5545 recurrence rules.

## v1.7.0 — 7 Dec 2026 (Feature update)

**Calendar holiday bars, birthday cake icons, household filter & pet reminders**

- Replaced birthday dots with crisp cake icons across Calendar (Month on phone & desktop, Day panel, Week, and Agenda) and the My Day mini-calendar, ensuring each person’s or pet’s name appears clearly in the birthday title.
- Turned multi-day holidays (school holidays, inset ranges, and multi-day bank holidays) into continuous horizontal spanning bars across each week row instead of repeated dots.
- Replaced the scrolling person strip with a compact multi-select household dropdown showing only immediate household members (parents/carers and children), keeping extended family, friends, and pet birthdays visible on the calendar automatically.
- Added a dedicated Pet reminders section inside the Remember tab with one-tap UK quick-add presets (flea & worming, vaccinations, vet check-up, pet insurance, grooming, and food & meds), pet profile filtering, and inline pet creation.
- Added the validated Pets reminder topic to shared household sync and displayed pet due reminders with a subtle paw icon on the calendar.

## v1.6.0 — 7 Dec 2026 (Feature update)

**Mobile letter scanner stability & pet and extended family birthdays**

- Replaced the heavy synchronous JPEG compression loop with a low-memory async encoder and orientation-aware width/height decode caps so tall phone photos do not crash mobile browsers.
- Promoted the resolution-capped in-app camera on phones, defaulted mobile to Fast direct scan (with Straighten & enhance still one tap away), released raw canvases before OCR upload, and added stale-callback and zero-canvas guards.
- Added a local recovery boundary inside the letter scanner, handled blank Android photo MIME types with a clear HEIC tip, and ensured oversized upload errors return clean JSON.
- Upgraded Birthdays & milestones with filter tabs (All, Household, Extended family, Pets, Friends & milestones), distinct icons, gotcha days, optional unknown birth year, and an inline quick-add form.
- Added a birthday group selector and inline person/pet quick-add inside the event drawer, and refreshed Settings to cover family, extended family, and pets.

## v1.5.0 — 7 Dec 2026 (Feature update)

**School hub, dedicated letter screen, UK wording & cleaner Settings**

- Replaced the Holidays tab with a dedicated School tab covering Overview, Events & clubs, Term dates & inset days, and a shared Kit & reminders checklist.
- Tucked local council term-date lookup, paste extraction, and school .ics upload behind a School setup button so everyday school dates stay uncluttered.
- Moved UK bank holiday imports out of School and into Family & settings (bank holidays still display on Calendar and My Day).
- Moved saved hospital letter photos onto their own dedicated full-page screen opened from Hospital and appointments, complete with multi-step zoom, 90° rotation, previous/next browsing, and back-button support.
- Collapsed the Settings changelog by default behind a View changelog button and introduced semantic version bumps by change size.
- Updated wording across the app to natural UK English.

## v1.4.1 — 7 Dec 2026 (Fix & polish)

**Hospital letter camera memory & crash fix**

- Decoded high-resolution phone camera photos directly downscaled via createImageBitmap to prevent mobile browser crashes and memory spikes.
- Rewrote document scan filters (Clean Scan Colour, Crisp B&W, and Greyscale) to run in-place using tiny low-resolution lighting maps and a rolling sharpen buffer, slashing peak RAM usage.
- Switched crop and preview stages to revocable blob URLs, skipped rendering hidden mobile preview panes, ran single-pass export, and released temporary canvases immediately.
- Added an optional toggle to skip document straightening/enhancement before reading, and raised local photo selection limit to 20 MB prior to compression.

## v1.4.0 — 7 Dec 2026 (Feature update)

**My Day focus, Calendar redesign, Hospital hub & Document Scan**

- Upgraded the centre tab to My Day, combining today’s plans with a unified Next 7 Days view of upcoming events and due reminders.
- Added an expandable inline mini-calendar and one-tap Quick Add button directly on My Day.
- Redesigned the dedicated Calendar tab with Month, Week, and Agenda views, calmer cell styling, and collapsible filters.
- Combined all hospital appointments, checklists, and scanned appointment letters into one dedicated Hospital tab.
- Added in-app Document Scan enhancement for letter photos with a camera framing guide, draggable 4-corner straighten crop, rotation, and Clean Scan (Colour), Crisp B&W, Greyscale, and Original modes.
- Added system back-button support to close open drawers or modals and step cleanly back through visited tabs.
- Added app version number and release changelog in Settings.

## v1.3.0 — 7 Dec 2026 (Feature update)

**Google Calendar sync, family birthdays & multi-school inset days**

- Added client-side Google Calendar sync with in-memory session tokens, calendar picker, import/send tabs, and confirmation prompts before modifying Google Calendar.
- Added birthday date picker to family member profiles with automatic yearly calendar syncing.
- Allowed selecting multiple schools when adding or editing inset days and school holidays.
- Updated branding to RememberThings with the RT monogram icon, Outfit typography, and deep navy and warm gold palette.

## v1.2.0 — 20 Nov 2026 (Feature update)

**Appointment letter scanner & school holiday calculator**

- Added hospital appointment letter scanning from camera, photos, or PDFs with automatic detail extraction and compressed private household storage.
- Added UK bank holiday import, local council term-date calculator, weekday-only school holiday spans, and .ics import/export.

## v1.0.0 — 1 Nov 2026 (Major release)

**Initial release**

- Launched shared family calendar, member profiles, invite codes, preparation checklists, birthdays countdown, reminders board, and light/dark themes.
