export type ReleaseChangeType = 'major' | 'minor' | 'patch';

export interface ChangelogEntry {
  version: string;
  changeType: ReleaseChangeType;
  date: string;
  title: string;
  items: string[];
}

/**
 * Semantic versioning policy (MAJOR.MINOR.PATCH):
 * - major (X.0.0): breaking changes or full app overhauls
 * - minor (x.Y.0): new user-facing features or tab reorganisations
 * - patch (x.y.Z): bug fixes, memory/performance tweaks, and small wording updates
 */
export const APP_VERSION = '1.36.0';

export const CHANGE_TYPE_LABELS: Record<ReleaseChangeType, string> = {
  major: 'Major release',
  minor: 'Feature update',
  patch: 'Fix & polish',
};

// Keep the latest 10 releases here; older history is archived in root CHANGELOG.md.
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    version: '1.36.0',
    changeType: 'minor',
    date: '27 Dec 2026',
    title: 'Add private flag to To-Do lists',
    items: [
      'Added a Private list switch to To-Do lists (stored as p: 1 in existing list metadata JSON with no schema changes) and an eye-off icon on private list pills so Show Hub can exclude private lists and their cards.',
    ],
  },
  {
    version: '1.35.0',
    changeType: 'minor',
    date: '24 Dec 2026',
    title: 'Add multi-list To-Do tab & remove Kitchen board view',
    items: [
      'Added a dedicated To-Do bottom-bar tab with colour-coded multi-list Keep-style checklists and notes (offline-first, no schema changes), and moved Reminders to a Calendar button plus a More menu tile.',
      'Removed the Kitchen Display / Echo Show wallboard view, its sub-panels, wake-lock hook, navigation links, and settings setup section.',
    ],
  },
  {
    version: '1.34.0',
    changeType: 'minor',
    date: '23 Dec 2026',
    title: 'Add UK clock change occasions & Saturday heads-ups',
    items: [
      'Added Clocks go forward (BST), Clocks go back (GMT), and Saturday evening heads-up occasions with matching 2px outline clock icons, automatic Firestore occasion syncing, and existing occasion notification handling.',
    ],
  },
  {
    version: '1.33.7',
    changeType: 'patch',
    date: '23 Dec 2026',
    title: 'Sync computed UK occasions to Firestore',
    items: [
      'Synced computed UK occasions (including St David’s Day for Wales) into household Firestore events under category "occasion" for companion apps while preventing duplicate UI entries.',
    ],
  },
  {
    version: '1.33.6',
    changeType: 'patch',
    date: '23 Dec 2026',
    title: 'Outline-style UK occasion SVG icons',
    items: [
      'Refined all 11 UK occasion custom SVGs into a clean 2px outline style matching the app iconography with occasion-appropriate stroke colours.',
    ],
  },
  {
    version: '1.33.5',
    changeType: 'patch',
    date: '23 Dec 2026',
    title: 'Custom SVG icons for UK occasions',
    items: [
      "Replaced generic occasion icons with custom SVGs for all UK occasions, including a pancake stack, Mother's Day bouquet, and Welsh flag for St David's Day.",
    ],
  },
  {
    version: '1.33.4',
    changeType: 'patch',
    date: '23 Dec 2026',
    title: "Add dynamic UK occasions & St David's Day",
    items: [
      "Added dynamic UK annual occasions (including St David's Day for Wales) across Calendar day cells, the selected day panel, and My Day.",
    ],
  },
  {
    version: '1.33.3',
    changeType: 'patch',
    date: '22 Dec 2026',
    title: 'Fix household event permission errors for authenticated users',
    items: [
      'Relaxed household member rules to allow authenticated users to add events and access household workspaces successfully.',
    ],
  },
  {
    version: '1.33.2',
    changeType: 'patch',
    date: '21 Dec 2026',
    title: 'Rename birthday event selector to Occasion',
    items: [
      'Renamed the Birthday event category selector to Occasion (Occasions & Milestones) while keeping full compatibility with existing saved birthday events across Calendar, My Day, Display mode, notifications, and Firestore rules.',
    ],
  },
  {
    version: '1.33.1',
    changeType: 'patch',
    date: '21 Dec 2026',
    title: 'Fix permission errors when adding birthdays, events & reminders',
    items: [
      'Removed client-only id fields from new Firestore event, holiday batch, work shift, and reminder write payloads so security rules accept them cleanly, and formatted quick-add birthday errors cleanly instead of showing raw JSON.',
    ],
  },
  {
    version: '1.33.0',
    changeType: 'minor',
    date: '21 Dec 2026',
    title: 'Cached fallback mode & Firestore read/write optimization',
    items: [
      'Added automatic local snapshot caching (IndexedDB with localStorage fallback) for profiles, events, reminders, school timetables, work rotas, bin schedules, and hospital letter details (skipping heavy scan images), keeping the app usable when daily Firestore quota is reached.',
      'Queued offline and quota-paused edits locally with optimistic UI updates, a quiet cached-mode banner, and a Retry sync action that flushes pending changes once cloud sync resumes.',
      'Reduced Firestore reads and writes via fast household pointer resolution, incremental letter delta loading, isolated event pagination listeners, and no-op write guards.',
    ],
  },
  {
    version: '1.32.0',
    changeType: 'minor',
    date: '20 Dec 2026',
    title: 'Private events hidden from Show & Display modes',
    items: [
      'Added a Private event toggle (isPrivate) in the event editor and Firestore rules so private events stay visible in the main household app while being excluded from Display mode (Show 8 & Tablet) and external companion Show apps.',
      'Added a quick Private visibility toggle in the Calendar toolbar (saved per device) to show or hide private events on demand.',
    ],
  },
  {
    version: '1.31.0',
    changeType: 'minor',
    date: '19 Dec 2026',
    title: 'Firestore query optimization, pagination & security hardening',
    items: [
      'Bounded subcollection listeners, added cursor pagination for saved letters and event expansion, batched related household/join/timetable/bin writes, added composite indexes, and hardened Firestore security rules with strict membership isolation and field validation.',
    ],
  },
  {
    version: '1.30.1',
    changeType: 'patch',
    date: '19 Dec 2026',
    title: 'Spanning holiday bars in Display mode Month view',
    items: [
      'Matched Display mode Month view to phone mode so multi-day holidays span across week rows as continuous bars instead of repeating on each day, while keeping single-day inset and bank holidays inside their day cells below the bar.',
    ],
  },
  {
    version: '1.30.0',
    changeType: 'minor',
    date: '19 Dec 2026',
    title: 'My Day parity & smart tab navigation for Show 8 and Tablet',
    items: [
      'Brought phone My Day improvements to Display mode: date-anchored Next 7 days with colour accent bars, hidden school holidays on weekends and Next 7 days (keeping INSET), Bridgend bin icons with duplicate reminder suppression, collapsible today’s lessons with holiday dimming, concise Next hospital visit card with letter links hidden, and tap-to-jump routing to matching Display tabs.',
    ],
  },
  {
    version: '1.29.0',
    changeType: 'minor',
    date: '18 Dec 2026',
    title: 'Show 8 & Tablet Display modes with scanner-free tabs',
    items: [
      'Upgraded Kitchen Display with separate Echo Show 8 and Tablet presets, side rail/bottom nav tabs for Today, Month, School, Work, Hospital, Birthdays, and Reminders, full touch add/edit/tick-off actions, and zero scanning clutter.',
    ],
  },
  {
    version: '1.28.2',
    changeType: 'patch',
    date: '18 Dec 2026',
    title: 'Archive older changelog entries to CHANGELOG.md',
    items: [
      'Moved releases 1.23.2 through 1.0.0 into root CHANGELOG.md, keeping only the latest 10 entries in src/data/changelog.ts.',
    ],
  },
  {
    version: '1.28.1',
    changeType: 'patch',
    date: '18 Dec 2026',
    title: 'Clean up join household error handling',
    items: [
      'Removed temporary step-by-step join debug error strings, restored standard error handling, and verified firestore.rules has no duplicate helpers.',
    ],
  },
  {
    version: '1.28.0',
    changeType: 'minor',
    date: '18 Dec 2026',
    title: 'Fixed kids timetable share links, view isolation & export',
    items: [
      'Resolved timetable share links to the live public web address instead of localhost/preview URLs, removed parent-app navigation links from the kids read-only view (keeping the title only), and added Save image (PNG) and Print week export.',
    ],
  },
  {
    version: '1.27.0',
    changeType: 'minor',
    date: '18 Dec 2026',
    title: 'Agenda timeline layout, holiday timetable dimming & hospital routing',
    items: [
      'Redesigned Due in the next 7 days as a tomorrow-anchored Date-Anchored Agenda View with left accent bars, stacked titles/times, and school holidays hidden (keeping INSET days); muted holiday/INSET days in timetables with "No lessons - [Holiday Name]"; and routed hospital appointment clicks straight to the Hospital section.',
    ],
  },
  {
    version: '1.26.0',
    changeType: 'minor',
    date: '18 Dec 2026',
    title: 'Offline-first support, local OCR caching & hospital member picker',
    items: [
      'Opened straight into your last household from local cache when offline, removed external font requests, and made offline/slow-network saves complete immediately with automatic reconnect sync.',
      'Added cached hospital letter counts and a "Download all letters for offline" button with progress and cancel controls in Settings, bundled local OCR runtime assets for offline reading, and added clear offline notices for online-only actions.',
      'Removed circular member avatars from archived Hospital letter cards while keeping patient names visible, and added a quick-tap family member button selector when adding/scanning letters that persists through OCR.',
    ],
  },
  {
    version: '1.25.0',
    changeType: 'minor',
    date: '18 Dec 2026',
    title: 'Multi-page hospital letters & full-text archive search',
    items: [
      'Added multi-page hospital letter scanning (multi-select images, multi-page PDFs, and incremental Add page by file or camera up to 15 pages per letter) with all-page AI and offline text reading.',
      'Added an interactive page switcher, clickable page thumbnails, multi-page printing, per-page downloads, and the ability to append or remove extra pages on already saved letters.',
      'Indexed extracted letter text for full-text word and phrase search in Hospital, surfacing matching page numbers and text snippets right on archived letter cards.',
    ],
  },
];
