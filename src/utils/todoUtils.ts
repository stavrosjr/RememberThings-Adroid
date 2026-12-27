import {
  LIMITS,
  PATTERNS,
  type ReminderNote,
  type TodoCard,
  type TodoCardKind,
  type TodoCheckItem,
  type TodoColorId,
  type TodoList,
} from '../types';
import { makeSafeId } from './dateUtils';

export const TODO_LIST_ID_PREFIX = 'todol_';
export const TODO_CARD_ID_PREFIX = 'todoc_';
export const DEFAULT_TODO_LIST_ID = 'todol_general';
export const TODO_MAX_ITEMS_PER_CARD = 35;
export const TODO_ITEM_TEXT_MAX = 140;
export const TODO_LIST_NAME_MAX = 40;
export const TODO_CARD_BODY_MAX = 1200;

export interface TodoColorMeta {
  id: TodoColorId;
  label: string;
  dotHex: string;
  cardClass: string;
  pillActiveClass: string;
  badgeClass: string;
  sheetClass: string;
  swatchClass: string;
}

export const TODO_COLORS: readonly TodoColorMeta[] = [
  {
    id: 'default',
    label: 'Paper',
    dotHex: '#64748B',
    cardClass:
      'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C]',
    pillActiveClass:
      'bg-white dark:bg-[#1E2E4D] border-[#CFC5AC] dark:border-[#496390] text-stone-900 dark:text-stone-50',
    badgeClass:
      'bg-[#F1ECE0] dark:bg-[#223250] text-stone-700 dark:text-stone-200',
    sheetClass:
      'bg-[#FDFBF5] dark:bg-[#111A2B]',
    swatchClass:
      'bg-white border-stone-300 dark:bg-[#152036] dark:border-[#496390]',
  },
  {
    id: 'blue',
    label: 'Sky',
    dotHex: '#2563EB',
    cardClass:
      'bg-[#EDF4FD] dark:bg-[#152642] border-[#C9DDF8] dark:border-[#294775]',
    pillActiveClass:
      'bg-[#E4EFFD] dark:bg-[#1B3156] border-[#96BDF4] dark:border-[#3D67A8] text-[#173B75] dark:text-[#CBE0FF]',
    badgeClass:
      'bg-[#DCEBFC] dark:bg-[#1F3A66] text-[#1A4386] dark:text-[#C5DDFF]',
    sheetClass:
      'bg-[#F3F8FE] dark:bg-[#111E35]',
    swatchClass:
      'bg-[#DCEBFC] border-[#8FB8F1] dark:bg-[#1F3A66] dark:border-[#4F80CE]',
  },
  {
    id: 'gold',
    label: 'Butter',
    dotHex: '#D97706',
    cardClass:
      'bg-[#FFF8DF] dark:bg-[#2B2413] border-[#F0DFA1] dark:border-[#55441D]',
    pillActiveClass:
      'bg-[#FFF3C4] dark:bg-[#3A2F15] border-[#E8C864] dark:border-[#8B6F2B] text-[#6B4A05] dark:text-[#FFE396]',
    badgeClass:
      'bg-[#FFEFB5] dark:bg-[#433516] text-[#734E04] dark:text-[#FFE18C]',
    sheetClass:
      'bg-[#FFFBEC] dark:bg-[#1E1A0F]',
    swatchClass:
      'bg-[#FFEFB5] border-[#E6C55C] dark:bg-[#433516] dark:border-[#A98631]',
  },
  {
    id: 'sage',
    label: 'Sage',
    dotHex: '#0F766E',
    cardClass:
      'bg-[#EAF4EE] dark:bg-[#132922] border-[#C3E0CF] dark:border-[#234C3E]',
    pillActiveClass:
      'bg-[#DEF0E5] dark:bg-[#18372D] border-[#8FC7A7] dark:border-[#33725E] text-[#134F3E] dark:text-[#BCEBD5]',
    badgeClass:
      'bg-[#D6ECE0] dark:bg-[#1D4236] text-[#145542] dark:text-[#B9EAD3]',
    sheetClass:
      'bg-[#F1F8F4] dark:bg-[#10211B]',
    swatchClass:
      'bg-[#D6ECE0] border-[#8BC4A4] dark:bg-[#1D4236] dark:border-[#45937A]',
  },
  {
    id: 'rose',
    label: 'Blush',
    dotHex: '#E11D48',
    cardClass:
      'bg-[#FDEEF1] dark:bg-[#2E1A23] border-[#F3CBD4] dark:border-[#5D2E42]',
    pillActiveClass:
      'bg-[#FBE2E7] dark:bg-[#3C202D] border-[#E7A2B2] dark:border-[#8B4261] text-[#881337] dark:text-[#FFC5D2]',
    badgeClass:
      'bg-[#FAD9E0] dark:bg-[#4A2536] text-[#8F153B] dark:text-[#FFC2D0]',
    sheetClass:
      'bg-[#FEF5F7] dark:bg-[#21131A]',
    swatchClass:
      'bg-[#FAD9E0] border-[#E59FB0] dark:bg-[#4A2536] dark:border-[#AF567A]',
  },
  {
    id: 'violet',
    label: 'Lavender',
    dotHex: '#7C3AED',
    cardClass:
      'bg-[#F2EEFD] dark:bg-[#221C38] border-[#D8CDF5] dark:border-[#43356E]',
    pillActiveClass:
      'bg-[#EAE2FB] dark:bg-[#2E254D] border-[#B6A1EC] dark:border-[#6550A6] text-[#4C1D95] dark:text-[#DDD1FF]',
    badgeClass:
      'bg-[#E4DAFA] dark:bg-[#372B5E] text-[#52209E] dark:text-[#D8CAFF]',
    sheetClass:
      'bg-[#F7F4FE] dark:bg-[#191529]',
    swatchClass:
      'bg-[#E4DAFA] border-[#B49EEB] dark:bg-[#372B5E] dark:border-[#816AD1]',
  },
  {
    id: 'peach',
    label: 'Peach',
    dotHex: '#EA580C',
    cardClass:
      'bg-[#FDF0E7] dark:bg-[#2D1F17] border-[#F1D3BE] dark:border-[#5A3A28]',
    pillActiveClass:
      'bg-[#FCE4D4] dark:bg-[#3B271C] border-[#E6B08C] dark:border-[#8C583B] text-[#7C2D12] dark:text-[#FFD2B5]',
    badgeClass:
      'bg-[#F9DBC7] dark:bg-[#472F21] text-[#853114] dark:text-[#FFCDB0]',
    sheetClass:
      'bg-[#FEF6F1] dark:bg-[#211711]',
    swatchClass:
      'bg-[#F9DBC7] border-[#E5AD88] dark:bg-[#472F21] dark:border-[#B2704B]',
  },
  {
    id: 'teal',
    label: 'Mint',
    dotHex: '#0891B2',
    cardClass:
      'bg-[#E8F4F7] dark:bg-[#132930] border-[#C1E0E8] dark:border-[#244E5A]',
    pillActiveClass:
      'bg-[#D9EEF3] dark:bg-[#193740] border-[#8DC6D4] dark:border-[#377485] text-[#115061] dark:text-[#B9ECF7]',
    badgeClass:
      'bg-[#CFE8EF] dark:bg-[#1D424D] text-[#125566] dark:text-[#B4EBF6]',
    sheetClass:
      'bg-[#F1F9FB] dark:bg-[#0F2026]',
    swatchClass:
      'bg-[#CFE8EF] border-[#89C4D2] dark:bg-[#1D424D] dark:border-[#4993A8]',
  },
] as const;

const TODO_COLOR_MAP = new Map<TodoColorId, TodoColorMeta>(
  TODO_COLORS.map((c) => [c.id, c])
);

export function isValidTodoColor(value: unknown): value is TodoColorId {
  return typeof value === 'string' && TODO_COLOR_MAP.has(value as TodoColorId);
}

export function getTodoColorMeta(color: TodoColorId | '' | undefined): TodoColorMeta {
  if (color && TODO_COLOR_MAP.has(color)) {
    return TODO_COLOR_MAP.get(color)!;
  }
  return TODO_COLOR_MAP.get('default')!;
}

export function resolveTodoCardColor(
  cardTint: TodoColorId | '',
  listColor: TodoColorId | undefined
): TodoColorMeta {
  if (cardTint && TODO_COLOR_MAP.has(cardTint)) {
    return TODO_COLOR_MAP.get(cardTint)!;
  }
  return getTodoColorMeta(listColor ?? 'default');
}

export function isTodoReminderDoc(r: Pick<ReminderNote, 'id' | 'notes'>): boolean {
  if (r.id.startsWith(TODO_LIST_ID_PREFIX) || r.id.startsWith(TODO_CARD_ID_PREFIX)) {
    return true;
  }
  return false;
}

export function makeTodoListId(): string {
  return makeSafeId('todol');
}

export function makeTodoCardId(): string {
  return makeSafeId('todoc');
}

export function makeTodoItemId(): string {
  return `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function sanitizeTodoCheckItems(items: TodoCheckItem[]): TodoCheckItem[] {
  const out: TodoCheckItem[] = [];
  for (const item of items) {
    const text = (item.text || '').replace(/\s+/g, ' ').trim().slice(0, TODO_ITEM_TEXT_MAX);
    if (!text) continue;
    const rawId = (item.id || '').trim();
    const id = PATTERNS.ID.test(rawId) ? rawId.slice(0, 32) : makeTodoItemId();
    out.push({ id, text, done: Boolean(item.done) });
    if (out.length >= TODO_MAX_ITEMS_PER_CARD) break;
  }
  return out;
}

export const DEFAULT_GENERAL_LIST: TodoList = {
  id: DEFAULT_TODO_LIST_ID,
  name: 'General',
  color: 'blue',
  order: 0,
  isPrivate: false,
  isVirtualDefault: true,
};

interface StoredListMeta {
  v: 1;
  t: 'l';
  c: TodoColorId;
  o: number;
  p?: 1 | boolean;
}

interface StoredCardMeta {
  v: 1;
  t: 'c';
  l: string;
  k: 'check' | 'note';
  c: TodoColorId | '';
  b?: string;
  i?: Array<[string, string, 0 | 1]>;
}

export function serializeTodoListMeta(
  color: TodoColorId,
  order: number,
  isPrivate = false
): string {
  const payload: StoredListMeta = {
    v: 1,
    t: 'l',
    c: isValidTodoColor(color) ? color : 'blue',
    o: Number.isFinite(order) ? Math.max(0, Math.min(9999, Math.trunc(order))) : 0,
    ...(isPrivate ? { p: 1 } : {}),
  };
  return JSON.stringify(payload);
}

export function serializeTodoCardMeta(input: {
  listId: string;
  kind: TodoCardKind;
  tint: TodoColorId | '';
  body: string;
  items: TodoCheckItem[];
}): { ok: true; notes: string } | { ok: false; error: string } {
  const safeListId = PATTERNS.ID.test(input.listId) ? input.listId : DEFAULT_TODO_LIST_ID;
  const safeTint: TodoColorId | '' =
    input.tint && isValidTodoColor(input.tint) ? input.tint : '';

  if (input.kind === 'checklist') {
    const cleanItems = sanitizeTodoCheckItems(input.items);
    const payload: StoredCardMeta = {
      v: 1,
      t: 'c',
      l: safeListId,
      k: 'check',
      c: safeTint,
      i: cleanItems.map((it) => [it.id, it.text, it.done ? 1 : 0]),
    };
    const notes = JSON.stringify(payload);
    if (notes.length > LIMITS.REMINDER_NOTES_MAX) {
      return {
        ok: false,
        error: 'This checklist is full — shorten a few items or split it into another card.',
      };
    }
    return { ok: true, notes };
  }

  let bodyText = (input.body || '').slice(0, TODO_CARD_BODY_MAX);
  const buildNoteJson = (text: string) =>
    JSON.stringify({
      v: 1,
      t: 'c',
      l: safeListId,
      k: 'note',
      c: safeTint,
      b: text,
    } satisfies StoredCardMeta);

  let notes = buildNoteJson(bodyText);
  while (notes.length > LIMITS.REMINDER_NOTES_MAX && bodyText.length > 0) {
    bodyText = bodyText.slice(0, Math.max(0, bodyText.length - 40));
    notes = buildNoteJson(bodyText);
  }
  if (notes.length > LIMITS.REMINDER_NOTES_MAX) {
    return {
      ok: false,
      error: 'Note is too long to save — trim a little text and try again.',
    };
  }
  return { ok: true, notes };
}

export function parseTodoLists(reminders: ReminderNote[]): TodoList[] {
  const parsed: TodoList[] = [];
  for (const r of reminders) {
    if (!r.id.startsWith(TODO_LIST_ID_PREFIX)) continue;
    let color: TodoColorId = 'blue';
    let order = 0;
    let isPrivate = false;
    try {
      const raw = JSON.parse(r.notes || '{}') as Partial<StoredListMeta>;
      if (isValidTodoColor(raw.c)) color = raw.c;
      if (typeof raw.o === 'number' && Number.isFinite(raw.o)) order = raw.o;
      isPrivate = raw.p === 1 || raw.p === true;
    } catch {
      // fall back to defaults if metadata JSON was malformed
    }
    const name = r.title.trim() || 'Untitled list';
    parsed.push({
      id: r.id,
      name,
      color,
      order,
      isPrivate,
    });
  }
  parsed.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.name.localeCompare(b.name, 'en-GB');
  });
  if (parsed.length === 0) {
    return [DEFAULT_GENERAL_LIST];
  }
  return parsed;
}

export function parseTodoCards(reminders: ReminderNote[]): TodoCard[] {
  const parsed: TodoCard[] = [];
  for (const r of reminders) {
    if (!r.id.startsWith(TODO_CARD_ID_PREFIX)) continue;
    let listId = DEFAULT_TODO_LIST_ID;
    let kind: TodoCardKind = 'checklist';
    let tint: TodoColorId | '' = '';
    let body = '';
    let items: TodoCheckItem[] = [];
    try {
      const raw = JSON.parse(r.notes || '{}') as Partial<StoredCardMeta>;
      if (typeof raw.l === 'string' && PATTERNS.ID.test(raw.l)) listId = raw.l;
      kind = raw.k === 'note' ? 'note' : 'checklist';
      if (raw.c && isValidTodoColor(raw.c)) tint = raw.c;
      if (typeof raw.b === 'string') body = raw.b;
      if (Array.isArray(raw.i)) {
        items = raw.i
          .filter(
            (entry): entry is [string, string, 0 | 1] =>
              Array.isArray(entry) && typeof entry[1] === 'string'
          )
          .map((entry, idx) => ({
            id:
              typeof entry[0] === 'string' && PATTERNS.ID.test(entry[0])
                ? entry[0]
                : `item_${idx}`,
            text: entry[1].slice(0, TODO_ITEM_TEXT_MAX),
            done: Boolean(entry[2]),
          }));
      }
    } catch {
      // fall back to plain note text if malformed
      kind = 'note';
      body = r.notes || '';
    }
    parsed.push({
      id: r.id,
      listId,
      title: r.title || 'Untitled',
      kind,
      tint,
      pinned: Boolean(r.pinned),
      items,
      body,
    });
  }
  return parsed.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.title.localeCompare(b.title, 'en-GB');
  });
}

export function getNextTodoListColor(existingLists: TodoList[]): TodoColorId {
  const palette: TodoColorId[] = ['blue', 'gold', 'sage', 'rose', 'violet', 'peach', 'teal'];
  const used = new Set(existingLists.map((l) => l.color));
  const unused = palette.find((c) => !used.has(c));
  return unused ?? palette[existingLists.length % palette.length];
}
