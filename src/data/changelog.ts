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
export const APP_VERSION = '1.31.0';

export const CHANGE_TYPE_LABELS: Record<ReleaseChangeType, string> = {
  major: 'Major release',
  minor: 'Feature update',
  patch: 'Fix & polish',
};

// Keep the latest 10 releases here; older history is archived in root CHANGELOG.md.
export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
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
  {
    version: '1.24.3',
    changeType: 'patch',
    date: '18 Dec 2026',
    title: 'Plain descriptive form placeholders across the app',
    items: [
      'Replaced sample names, addresses, property IDs, and dummy examples in form placeholders and validation hints with plain labels while keeping saved household bin settings in Firestore.',
    ],
  },
];
