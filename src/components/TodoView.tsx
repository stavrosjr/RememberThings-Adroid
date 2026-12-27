import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  EyeOff,
  FileText,
  Palette,
  Pencil,
  Pin,
  Plus,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useFamily } from '../context/FamilyContext';
import { useBackNavigation } from '../hooks/useBackNavigation';
import {
  LIMITS,
  type TodoCard,
  type TodoCardKind,
  type TodoCheckItem,
  type TodoColorId,
  type TodoList,
} from '../types';
import {
  DEFAULT_TODO_LIST_ID,
  TODO_CARD_BODY_MAX,
  TODO_COLORS,
  TODO_ITEM_TEXT_MAX,
  TODO_LIST_NAME_MAX,
  TODO_MAX_ITEMS_PER_CARD,
  getNextTodoListColor,
  getTodoColorMeta,
  makeTodoItemId,
  resolveTodoCardColor,
} from '../utils/todoUtils';

const LAST_LIST_STORAGE_KEY = 'rememberthings_active_todo_list_v1';

interface CardSheetDraft {
  id?: string;
  listId: string;
  title: string;
  kind: TodoCardKind;
  tint: TodoColorId | '';
  pinned: boolean;
  items: TodoCheckItem[];
  body: string;
}

interface ListSheetState {
  open: boolean;
  editingListId?: string;
  name: string;
  color: TodoColorId;
  isPrivate: boolean;
}

export function TodoView() {
  const {
    todoLists,
    todoCards,
    saveTodoList,
    deleteTodoList,
    saveTodoCard,
    toggleTodoCardPin,
    deleteTodoCard,
    showToast,
  } = useFamily();

  const [selectedListId, setSelectedListId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LAST_LIST_STORAGE_KEY) || DEFAULT_TODO_LIST_ID;
    } catch {
      return DEFAULT_TODO_LIST_ID;
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [cardSheet, setCardSheet] = useState<CardSheetDraft | null>(null);
  const [quickAddText, setQuickAddText] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editingItemDraft, setEditingItemDraft] = useState('');
  const [completedOpen, setCompletedOpen] = useState(false);
  const [tintPickerOpen, setTintPickerOpen] = useState(false);
  const [confirmDeleteCard, setConfirmDeleteCard] = useState(false);
  const [savingCard, setSavingCard] = useState(false);

  const [listSheet, setListSheet] = useState<ListSheetState>({
    open: false,
    name: '',
    color: 'blue',
    isPrivate: false,
  });
  const [confirmDeleteList, setConfirmDeleteList] = useState(false);
  const [savingList, setSavingList] = useState(false);

  const inFlightToggleRef = useRef<Set<string>>(new Set());
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const listNameInputRef = useRef<HTMLInputElement | null>(null);

  const activeList = useMemo<TodoList>(() => {
    return todoLists.find((l) => l.id === selectedListId) ?? todoLists[0];
  }, [todoLists, selectedListId]);

  useEffect(() => {
    if (activeList?.id && activeList.id !== selectedListId) {
      setSelectedListId(activeList.id);
    }
  }, [activeList?.id, selectedListId]);

  useEffect(() => {
    if (!activeList?.id) return;
    try {
      window.localStorage.setItem(LAST_LIST_STORAGE_KEY, activeList.id);
    } catch {
      // ignore storage errors
    }
  }, [activeList?.id]);

  const cardCountByListId = useMemo(() => {
    const map = new Map<string, number>();
    for (const card of todoCards) {
      map.set(card.listId, (map.get(card.listId) ?? 0) + 1);
    }
    return map;
  }, [todoCards]);

  const activeListCards = useMemo(() => {
    const knownListIds = new Set(todoLists.map((l) => l.id));
    return todoCards.filter(
      (c) =>
        c.listId === activeList.id ||
        (activeList.id === todoLists[0]?.id && !knownListIds.has(c.listId))
    );
  }, [todoCards, todoLists, activeList.id]);

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeListCards;
    return activeListCards.filter((card) => {
      if (card.title.toLowerCase().includes(q)) return true;
      if (card.kind === 'note' && card.body.toLowerCase().includes(q)) return true;
      if (
        card.kind === 'checklist' &&
        card.items.some((it) => it.text.toLowerCase().includes(q))
      ) {
        return true;
      }
      return false;
    });
  }, [activeListCards, searchQuery]);

  const { pinnedCards, otherCards } = useMemo(() => {
    const pinned: TodoCard[] = [];
    const others: TodoCard[] = [];
    for (const card of filteredCards) {
      if (card.pinned) pinned.push(card);
      else others.push(card);
    }
    return { pinnedCards: pinned, otherCards: others };
  }, [filteredCards]);

  const closeCardSheet = useCallback(() => {
    setCardSheet(null);
    setQuickAddText('');
    setEditingItemId(null);
    setEditingItemDraft('');
    setCompletedOpen(false);
    setTintPickerOpen(false);
    setConfirmDeleteCard(false);
  }, []);

  const closeListSheet = useCallback(() => {
    setListSheet((prev) => ({ ...prev, open: false }));
    setConfirmDeleteList(false);
  }, []);

  useBackNavigation({
    isOpen: Boolean(cardSheet),
    onClose: closeCardSheet,
    modalKey: 'todo-card',
  });
  useBackNavigation({
    isOpen: listSheet.open,
    onClose: closeListSheet,
    modalKey: 'todo-list',
  });

  useEffect(() => {
    if (!listSheet.open) return;
    const t = window.setTimeout(() => listNameInputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [listSheet.open]);

  const openNewCardSheet = useCallback(
    (kind: TodoCardKind = 'checklist') => {
      setConfirmDeleteCard(false);
      setCompletedOpen(false);
      setTintPickerOpen(false);
      setEditingItemId(null);
      setEditingItemDraft('');
      setQuickAddText('');
      setCardSheet({
        listId: activeList.id,
        title: '',
        kind,
        tint: '',
        pinned: false,
        items: [],
        body: '',
      });
    },
    [activeList.id]
  );

  const openEditCardSheet = useCallback((card: TodoCard) => {
    setConfirmDeleteCard(false);
    setCompletedOpen(false);
    setTintPickerOpen(false);
    setEditingItemId(null);
    setEditingItemDraft('');
    setQuickAddText('');
    setCardSheet({
      id: card.id,
      listId: card.listId,
      title: card.title,
      kind: card.kind,
      tint: card.tint,
      pinned: card.pinned,
      items: card.items.map((it) => ({ ...it })),
      body: card.body,
    });
  }, []);

  const openCreateListSheet = useCallback(() => {
    setConfirmDeleteList(false);
    setListSheet({
      open: true,
      editingListId: undefined,
      name: '',
      color: getNextTodoListColor(todoLists),
      isPrivate: false,
    });
  }, [todoLists]);

  const openEditListSheet = useCallback((list: TodoList) => {
    setConfirmDeleteList(false);
    setListSheet({
      open: true,
      editingListId: list.id,
      name: list.name,
      color: list.color,
      isPrivate: Boolean(list.isPrivate),
    });
  }, []);

  const handleSaveList = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = listSheet.name.trim();
    if (!cleanName) {
      showToast('Enter a list name.', 'error');
      return;
    }
    setSavingList(true);
    try {
      const saved = await saveTodoList({
        id: listSheet.editingListId,
        name: cleanName,
        color: listSheet.color,
        isPrivate: listSheet.isPrivate,
      });
      if (saved) {
        setSelectedListId(saved.id);
      }
      closeListSheet();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save list.', 'error');
    } finally {
      setSavingList(false);
    }
  };

  const handleDeleteActiveList = async () => {
    if (!listSheet.editingListId) return;
    if (!confirmDeleteList) {
      setConfirmDeleteList(true);
      return;
    }
    setSavingList(true);
    try {
      const targetId = listSheet.editingListId;
      await deleteTodoList(targetId);
      const fallback = todoLists.find((l) => l.id !== targetId);
      setSelectedListId(fallback?.id ?? DEFAULT_TODO_LIST_ID);
      closeListSheet();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete list.', 'error');
    } finally {
      setSavingList(false);
    }
  };

  // Race-guarded one-tap check-off toggle on grid cards
  const handleToggleGridItem = useCallback(
    async (card: TodoCard, itemId: string) => {
      const lockKey = `${card.id}:${itemId}`;
      if (inFlightToggleRef.current.has(lockKey)) return;
      inFlightToggleRef.current.add(lockKey);
      try {
        const nextItems = card.items.map((it) =>
          it.id === itemId ? { ...it, done: !it.done } : it
        );
        await saveTodoCard({
          id: card.id,
          listId: card.listId,
          title: card.title,
          kind: card.kind,
          tint: card.tint,
          pinned: card.pinned,
          items: nextItems,
          body: card.body,
        });
      } catch {
        // toast already shown by context
      } finally {
        inFlightToggleRef.current.delete(lockKey);
      }
    },
    [saveTodoCard]
  );

  // Race-guarded one-tap check-off toggle inside expanded card sheet
  const handleToggleSheetItem = useCallback(
    async (itemId: string) => {
      if (!cardSheet) return;
      const lockKey = `sheet:${cardSheet.id || 'new'}:${itemId}`;
      if (inFlightToggleRef.current.has(lockKey)) return;
      inFlightToggleRef.current.add(lockKey);
      try {
        const nextItems = cardSheet.items.map((it) =>
          it.id === itemId ? { ...it, done: !it.done } : it
        );
        const nextDraft: CardSheetDraft = { ...cardSheet, items: nextItems };
        setCardSheet(nextDraft);
        if (cardSheet.id) {
          await saveTodoCard(nextDraft);
        }
      } catch {
        // revert only on validation error
      } finally {
        inFlightToggleRef.current.delete(lockKey);
      }
    },
    [cardSheet, saveTodoCard]
  );

  const handleQuickAddItem = useCallback(async () => {
    if (!cardSheet) return;
    const text = quickAddText.replace(/\s+/g, ' ').trim().slice(0, TODO_ITEM_TEXT_MAX);
    if (!text) return;
    if (cardSheet.items.length >= TODO_MAX_ITEMS_PER_CARD) {
      showToast(`Keep each checklist under ${TODO_MAX_ITEMS_PER_CARD} items.`, 'error');
      return;
    }
    const newItem: TodoCheckItem = { id: makeTodoItemId(), text, done: false };
    const nextDraft: CardSheetDraft = {
      ...cardSheet,
      items: [...cardSheet.items, newItem],
    };
    setQuickAddText('');
    setCardSheet(nextDraft);
    window.setTimeout(() => quickAddInputRef.current?.focus(), 0);
    if (cardSheet.id) {
      try {
        await saveTodoCard(nextDraft);
      } catch {
        // rollback if serialized limit exceeded
        setCardSheet(cardSheet);
      }
    }
  }, [cardSheet, quickAddText, saveTodoCard, showToast]);

  const handleCommitItemEdit = useCallback(async () => {
    if (!cardSheet || !editingItemId) return;
    const clean = editingItemDraft.replace(/\s+/g, ' ').trim().slice(0, TODO_ITEM_TEXT_MAX);
    const nextItems = clean
      ? cardSheet.items.map((it) => (it.id === editingItemId ? { ...it, text: clean } : it))
      : cardSheet.items.filter((it) => it.id !== editingItemId);
    const nextDraft: CardSheetDraft = { ...cardSheet, items: nextItems };
    setEditingItemId(null);
    setEditingItemDraft('');
    setCardSheet(nextDraft);
    if (cardSheet.id) {
      try {
        await saveTodoCard(nextDraft);
      } catch {
        setCardSheet(cardSheet);
      }
    }
  }, [cardSheet, editingItemId, editingItemDraft, saveTodoCard]);

  const handleDeleteSheetItem = useCallback(
    async (itemId: string) => {
      if (!cardSheet) return;
      const nextDraft: CardSheetDraft = {
        ...cardSheet,
        items: cardSheet.items.filter((it) => it.id !== itemId),
      };
      setCardSheet(nextDraft);
      if (editingItemId === itemId) {
        setEditingItemId(null);
        setEditingItemDraft('');
      }
      if (cardSheet.id) {
        try {
          await saveTodoCard(nextDraft);
        } catch {
          setCardSheet(cardSheet);
        }
      }
    },
    [cardSheet, editingItemId, saveTodoCard]
  );

  const handleSaveCardSheet = useCallback(
    async (closeAfter = true) => {
      if (!cardSheet) return;
      const pendingQuick = quickAddText.replace(/\s+/g, ' ').trim().slice(0, TODO_ITEM_TEXT_MAX);
      const mergedItems =
        cardSheet.kind === 'checklist' && pendingQuick
          ? [...cardSheet.items, { id: makeTodoItemId(), text: pendingQuick, done: false }]
          : cardSheet.items;
      const cleanTitle = cardSheet.title.trim();
      const hasContent =
        Boolean(cleanTitle) ||
        (cardSheet.kind === 'checklist' ? mergedItems.length > 0 : Boolean(cardSheet.body.trim()));

      if (!hasContent) {
        if (closeAfter) closeCardSheet();
        return;
      }

      setSavingCard(true);
      try {
        const saved = await saveTodoCard({
          ...cardSheet,
          items: mergedItems,
        });
        setQuickAddText('');
        if (saved && !closeAfter) {
          setCardSheet({ ...saved });
          showToast('Saved', 'success');
        } else if (closeAfter) {
          closeCardSheet();
        }
      } catch {
        // toast already shown by context
      } finally {
        setSavingCard(false);
      }
    },
    [cardSheet, quickAddText, saveTodoCard, closeCardSheet, showToast]
  );

  const handleDeleteCardFromSheet = useCallback(async () => {
    if (!cardSheet?.id) {
      closeCardSheet();
      return;
    }
    if (!confirmDeleteCard) {
      setConfirmDeleteCard(true);
      return;
    }
    setSavingCard(true);
    try {
      await deleteTodoCard(cardSheet.id);
      closeCardSheet();
    } catch {
      // toast handled by context
    } finally {
      setSavingCard(false);
    }
  }, [cardSheet?.id, confirmDeleteCard, deleteTodoCard, closeCardSheet]);

  const activeListMeta = getTodoColorMeta(activeList.color);
  const sheetList = useMemo(
    () => todoLists.find((l) => l.id === cardSheet?.listId) ?? activeList,
    [todoLists, cardSheet?.listId, activeList]
  );
  const sheetListMeta = getTodoColorMeta(sheetList.color);
  const sheetColorMeta = cardSheet
    ? resolveTodoCardColor(cardSheet.tint, sheetList.color)
    : activeListMeta;

  const sheetOpenItems = useMemo(
    () => (cardSheet ? cardSheet.items.filter((it) => !it.done) : []),
    [cardSheet]
  );
  const sheetDoneItems = useMemo(
    () => (cardSheet ? cardSheet.items.filter((it) => it.done) : []),
    [cardSheet]
  );

  const renderCard = (card: TodoCard) => {
    const colorMeta = resolveTodoCardColor(card.tint, activeList.color);
    const openItems = card.items.filter((it) => !it.done);
    const doneItems = card.items.filter((it) => it.done);
    const previewItems = openItems.slice(0, 6);
    const hiddenOpenCount = Math.max(0, openItems.length - previewItems.length);

    return (
      <article
        key={card.id}
        className={`break-inside-avoid mb-3 sm:mb-3.5 rounded-2xl border p-3.5 transition-shadow hover:shadow-sm ${colorMeta.cardClass}`}
      >
        <div className="flex items-start justify-between gap-1.5">
          <button
            type="button"
            onClick={() => openEditCardSheet(card)}
            className="text-left min-w-0 flex-1 font-display text-[15px] font-bold leading-snug text-brand-900 dark:text-stone-50"
          >
            {card.title}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleTodoCardPin(card);
            }}
            aria-label={card.pinned ? `Unpin ${card.title}` : `Pin ${card.title}`}
            className={`-mt-2 -mr-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors shrink-0 ${
              card.pinned
                ? 'text-brand-800 dark:text-gold-400'
                : 'text-stone-400/80 hover:text-brand-900 dark:hover:text-stone-100'
            }`}
          >
            <Pin className={`w-4 h-4 ${card.pinned ? 'fill-current' : ''}`} />
          </button>
        </div>

        {card.kind === 'checklist' ? (
          <div className="mt-1.5 space-y-0.5">
            {previewItems.map((it) => (
              <div key={it.id} className="flex items-start gap-1">
                <button
                  type="button"
                  onClick={() => void handleToggleGridItem(card, it.id)}
                  aria-label={`Mark ${it.text} done`}
                  className="-ml-2.5 min-w-[44px] min-h-[38px] flex items-center justify-center text-stone-500 dark:text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0 rounded-lg"
                >
                  <Square className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => openEditCardSheet(card)}
                  className="text-left text-[13.5px] leading-snug text-stone-800 dark:text-stone-200 pt-2 pb-1.5 min-w-0 flex-1 break-words"
                >
                  {it.text}
                </button>
              </div>
            ))}

            {previewItems.length === 0 && doneItems.length === 0 && (
              <button
                type="button"
                onClick={() => openEditCardSheet(card)}
                className="w-full text-left text-xs text-stone-500 dark:text-stone-400 pt-1 pb-0.5"
              >
                Tap to add items...
              </button>
            )}

            {(hiddenOpenCount > 0 || doneItems.length > 0) && (
              <button
                type="button"
                onClick={() => openEditCardSheet(card)}
                className="pt-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400 tabular-nums hover:underline text-left block w-full"
              >
                {hiddenOpenCount > 0 && <span>+{hiddenOpenCount} more</span>}
                {hiddenOpenCount > 0 && doneItems.length > 0 && <span aria-hidden="true"> · </span>}
                {doneItems.length > 0 && (
                  <span>
                    {doneItems.length} completed
                  </span>
                )}
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => openEditCardSheet(card)}
            className="mt-1.5 w-full text-left text-[13.5px] leading-relaxed text-stone-800 dark:text-stone-200 whitespace-pre-wrap break-words line-clamp-6"
          >
            {card.body || (
              <span className="text-stone-400 dark:text-stone-500">Tap to write a note...</span>
            )}
          </button>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Header matching mockup */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-brand-900 dark:text-stone-50 leading-tight">
            To-Do
          </h1>
          <p className="text-xs sm:text-sm text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
            {activeList.name} · {activeListCards.length}{' '}
            {activeListCards.length === 1 ? 'card' : 'cards'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => openNewCardSheet('checklist')}
          className="inline-flex items-center gap-1.5 px-4 min-h-[44px] text-sm font-semibold text-brand-950 bg-[#FFCB15] hover:bg-[#f2be00] rounded-full shadow-xs transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>New note</span>
        </button>
      </div>

      {/* Custom-named & colour-coded List Switcher Pills */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5 -mx-1 px-1">
        {todoLists.map((list) => {
          const meta = getTodoColorMeta(list.color);
          const isActive = list.id === activeList.id;
          const count = cardCountByListId.get(list.id) ?? 0;
          return (
            <div key={list.id} className="inline-flex items-center shrink-0">
              <button
                type="button"
                onClick={() => setSelectedListId(list.id)}
                aria-pressed={isActive}
                className={`inline-flex items-center gap-2 min-h-[44px] px-3.5 text-sm font-medium border rounded-full transition-colors whitespace-nowrap ${
                  isActive
                    ? `${meta.pillActiveClass} font-semibold shadow-2xs`
                    : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: meta.dotHex }}
                />
                <span>{list.name}</span>
                {list.isPrivate && (
                  <EyeOff
                    aria-label="Private list"
                    className="w-3.5 h-3.5 opacity-65 shrink-0"
                  />
                )}
                {count > 0 && (
                  <span className="text-xs opacity-65 tabular-nums">{count}</span>
                )}
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => openEditListSheet(activeList)}
          aria-label={`Edit ${activeList.name} list`}
          title="Rename, recolour, or delete active list"
          className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full border border-[#E6DFCC] dark:border-[#283A5C] bg-white dark:bg-[#152036] text-stone-600 dark:text-stone-300 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45] transition-colors shrink-0"
        >
          <Pencil className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={openCreateListSheet}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 text-sm font-semibold text-brand-900 dark:text-gold-400 bg-white dark:bg-[#152036] border border-dashed border-[#CFC5AC] dark:border-[#3B527A] hover:bg-[#F9F5E8] dark:hover:bg-[#1C2A45] rounded-full transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>New list</span>
        </button>
      </div>

      {/* Search notes & checklists */}
      <div className="relative">
        <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search notes & checklists..."
          aria-label="Search To-Do notes and checklists"
          className="w-full pl-10 pr-4 min-h-[44px] text-sm bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
        />
      </div>

      {/* 2-Column Google Keep-Style Masonry Grid */}
      {filteredCards.length === 0 ? (
        <section className={`rounded-2xl border p-8 text-center space-y-3 ${activeListMeta.cardClass}`}>
          <p className="font-display text-base font-bold text-brand-900 dark:text-stone-100">
            {searchQuery.trim()
              ? 'No matching notes in this list'
              : `No notes in ${activeList.name} yet`}
          </p>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-stone-300 max-w-sm mx-auto">
            {searchQuery.trim()
              ? 'Try another word or switch to a different list above.'
              : 'Capture quick checklists or plain notes with no due dates or calendar clutter.'}
          </p>
          {!searchQuery.trim() && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => openNewCardSheet('checklist')}
                className="inline-flex items-center gap-1.5 px-4 min-h-[44px] text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 rounded-xl transition-colors"
              >
                <CheckSquare className="w-4 h-4" />
                <span>Add checklist</span>
              </button>
              <button
                type="button"
                onClick={() => openNewCardSheet('note')}
                className="inline-flex items-center gap-1.5 px-4 min-h-[44px] text-sm font-medium text-brand-900 dark:text-stone-100 bg-white/90 dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-white dark:hover:bg-[#1C2A45] rounded-xl transition-colors"
              >
                <FileText className="w-4 h-4" />
                <span>Add note</span>
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-4">
          {pinnedCards.length > 0 && (
            <section aria-label="Pinned cards" className="space-y-2">
              <p className="text-xs font-semibold text-stone-500 dark:text-stone-400 px-0.5">
                Pinned
              </p>
              <div className="columns-2 md:columns-3 lg:columns-4 gap-3 sm:gap-3.5">
                {pinnedCards.map(renderCard)}
              </div>
            </section>
          )}

          {otherCards.length > 0 && (
            <section aria-label="Other cards" className="space-y-2">
              {pinnedCards.length > 0 && (
                <p className="text-xs font-semibold text-stone-500 dark:text-stone-400 px-0.5">
                  Others
                </p>
              )}
              <div className="columns-2 md:columns-3 lg:columns-4 gap-3 sm:gap-3.5">
                {otherCards.map(renderCard)}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Expanded Card Bottom Sheet / Modal */}
      {cardSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={cardSheet.id ? 'Edit to-do card' : 'New to-do card'}
        >
          <div
            className="fixed inset-0 bg-stone-950/55 backdrop-blur-[1px]"
            onClick={() => void handleSaveCardSheet(true)}
            aria-hidden="true"
          />
          <div
            className={`relative z-10 w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E6DFCC] dark:border-[#283A5C] shadow-2xl flex flex-col max-h-[calc(92dvh-var(--safe-top))] pb-safe ${sheetColorMeta.sheetClass}`}
          >
            {/* Mobile drag handle */}
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <span className="w-10 h-1 rounded-full bg-stone-300 dark:bg-[#3B527A]" />
            </div>

            {/* Top controls row */}
            <div className="px-4 sm:px-5 pt-2 sm:pt-4 pb-2 flex items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold truncate max-w-[55%] ${sheetListMeta.badgeClass}`}
              >
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: sheetListMeta.dotHex }}
                />
                <span className="truncate">{sheetList.name}</span>
                {sheetList.isPrivate && (
                  <EyeOff aria-label="Private list" className="w-3 h-3 opacity-70 shrink-0" />
                )}
              </span>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setTintPickerOpen((v) => !v)}
                  aria-expanded={tintPickerOpen}
                  aria-label="Choose card colour tint"
                  title="Card colour tint"
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors ${
                    tintPickerOpen
                      ? 'bg-brand-100 dark:bg-[#223250] text-brand-900 dark:text-gold-400'
                      : 'text-stone-500 dark:text-stone-300 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <Palette className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCardSheet((prev) => (prev ? { ...prev, pinned: !prev.pinned } : prev))
                  }
                  aria-pressed={cardSheet.pinned}
                  aria-label={cardSheet.pinned ? 'Unpin card' : 'Pin card'}
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full transition-colors ${
                    cardSheet.pinned
                      ? 'text-brand-800 dark:text-gold-400 bg-black/5 dark:bg-white/10'
                      : 'text-stone-500 dark:text-stone-300 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <Pin className={`w-4 h-4 ${cardSheet.pinned ? 'fill-current' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={closeCardSheet}
                  aria-label="Close card"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full bg-brand-900 text-white hover:bg-brand-800 dark:bg-[#223250] dark:hover:bg-[#2C4064] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Optional per-card colour tint picker */}
            {tintPickerOpen && (
              <div className="px-4 sm:px-5 pb-2.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCardSheet((prev) => (prev ? { ...prev, tint: '' } : prev))
                  }
                  className={`min-h-[38px] px-3 rounded-full text-xs font-medium border transition-colors ${
                    cardSheet.tint === ''
                      ? 'border-brand-700 dark:border-gold-400 bg-white dark:bg-[#1E2E4D] text-brand-900 dark:text-gold-400 font-semibold'
                      : 'border-[#DAD1BA] dark:border-[#33486E] bg-white/70 dark:bg-[#152036] text-stone-600 dark:text-stone-300'
                  }`}
                >
                  Match list
                </button>
                {TODO_COLORS.map((c) => {
                  const selected = cardSheet.tint === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setCardSheet((prev) => (prev ? { ...prev, tint: c.id } : prev))
                      }
                      aria-label={`${c.label} tint`}
                      title={c.label}
                      className={`w-9 h-9 rounded-full border-2 flex items-center justify-center transition-transform ${
                        c.swatchClass
                      } ${selected ? 'scale-110 ring-2 ring-brand-700 dark:ring-gold-400' : ''}`}
                    >
                      {selected && <Check className="w-3.5 h-3.5 text-brand-900 dark:text-white" />}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Scrollable body */}
            <div className="px-4 sm:px-5 pb-4 overflow-y-auto flex-1 space-y-3.5">
              {/* Editable title */}
              <input
                type="text"
                maxLength={LIMITS.REMINDER_TITLE_MAX}
                value={cardSheet.title}
                onChange={(e) =>
                  setCardSheet((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                }
                placeholder={cardSheet.kind === 'checklist' ? 'Checklist title' : 'Note title'}
                aria-label="Card title"
                className="w-full bg-transparent font-display text-xl sm:text-2xl font-extrabold text-brand-900 dark:text-stone-50 placeholder:text-stone-400 focus:outline-none"
              />

              {/* Compact card kind switcher (Checklist vs Note) */}
              <div className="inline-flex p-0.5 bg-black/5 dark:bg-white/10 rounded-xl">
                <button
                  type="button"
                  onClick={() =>
                    setCardSheet((prev) => (prev ? { ...prev, kind: 'checklist' } : prev))
                  }
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-[10px] transition-colors ${
                    cardSheet.kind === 'checklist'
                      ? 'bg-white dark:bg-[#152036] text-brand-900 dark:text-stone-50 shadow-2xs'
                      : 'text-stone-600 dark:text-stone-300'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  Checklist
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCardSheet((prev) => (prev ? { ...prev, kind: 'note' } : prev))
                  }
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-[10px] transition-colors ${
                    cardSheet.kind === 'note'
                      ? 'bg-white dark:bg-[#152036] text-brand-900 dark:text-stone-50 shadow-2xs'
                      : 'text-stone-600 dark:text-stone-300'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Note
                </button>
              </div>

              {cardSheet.kind === 'checklist' ? (
                <div className="space-y-3">
                  {/* Quick-add item bar matching mockup */}
                  <div className="flex items-center gap-2 bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-2xl pl-3.5 pr-1.5 py-1.5">
                    <input
                      ref={quickAddInputRef}
                      type="text"
                      maxLength={TODO_ITEM_TEXT_MAX}
                      value={quickAddText}
                      onChange={(e) => setQuickAddText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleQuickAddItem();
                        }
                      }}
                      placeholder="Add item to list..."
                      aria-label="Add item to checklist"
                      className="flex-1 min-w-0 bg-transparent text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none min-h-[36px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleQuickAddItem()}
                      disabled={!quickAddText.trim()}
                      aria-label="Add item"
                      className="min-w-[44px] min-h-[44px] rounded-full bg-[#FFCB15] hover:bg-[#f2be00] disabled:opacity-45 text-brand-950 flex items-center justify-center transition-colors shrink-0"
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Active unchecked items */}
                  {sheetOpenItems.length > 0 && (
                    <div className="divide-y divide-black/6 dark:divide-white/8">
                      {sheetOpenItems.map((it) => {
                        const isEditing = editingItemId === it.id;
                        return (
                          <div key={it.id} className="flex items-center gap-1 py-0.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleSheetItem(it.id)}
                              aria-label={`Mark ${it.text} done`}
                              className="-ml-2 min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-500 dark:text-stone-400 hover:text-brand-700 dark:hover:text-gold-400 shrink-0 rounded-xl"
                            >
                              <Square className="w-5 h-5" />
                            </button>

                            {isEditing ? (
                              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                <input
                                  type="text"
                                  autoFocus
                                  maxLength={TODO_ITEM_TEXT_MAX}
                                  value={editingItemDraft}
                                  onChange={(e) => setEditingItemDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void handleCommitItemEdit();
                                    } else if (e.key === 'Escape') {
                                      setEditingItemId(null);
                                      setEditingItemDraft('');
                                    }
                                  }}
                                  onBlur={() => void handleCommitItemEdit()}
                                  aria-label="Edit checklist item"
                                  className="flex-1 min-w-0 px-2.5 py-2 text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-lg text-stone-900 dark:text-stone-100"
                                />
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => void handleDeleteSheetItem(it.id)}
                                  aria-label={`Delete ${it.text}`}
                                  className="min-w-[44px] min-h-[44px] flex items-center justify-center text-rose-600 dark:text-rose-400 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/35 shrink-0"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            ) : (
                              <>
                                <span className="flex-1 min-w-0 text-[15px] text-stone-900 dark:text-stone-100 break-words">
                                  {it.text}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingItemId(it.id);
                                    setEditingItemDraft(it.text);
                                  }}
                                  aria-label={`Edit ${it.text}`}
                                  className="-mr-2 min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-400 hover:text-brand-900 dark:hover:text-stone-100 rounded-xl shrink-0"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {sheetOpenItems.length === 0 && sheetDoneItems.length === 0 && (
                    <p className="text-xs text-stone-500 dark:text-stone-400 py-2">
                      Add your first item above — tap + or press Enter.
                    </p>
                  )}

                  {/* Collapsible Completed section */}
                  {sheetDoneItems.length > 0 && (
                    <div className="pt-2 border-t border-black/10 dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setCompletedOpen((v) => !v)}
                        aria-expanded={completedOpen}
                        className="w-full min-h-[44px] flex items-center gap-2 text-sm font-medium text-stone-600 dark:text-stone-300 text-left tabular-nums"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-150 ${
                            completedOpen ? 'rotate-0' : '-rotate-90'
                          }`}
                        />
                        <span>Completed ({sheetDoneItems.length})</span>
                      </button>

                      {completedOpen && (
                        <div className="space-y-0.5 pt-1">
                          {sheetDoneItems.map((it) => (
                            <div key={it.id} className="flex items-center gap-1 opacity-75">
                              <button
                                type="button"
                                onClick={() => void handleToggleSheetItem(it.id)}
                                aria-label={`Mark ${it.text} not done`}
                                className="-ml-2 min-w-[44px] min-h-[44px] flex items-center justify-center text-brand-900 dark:text-gold-400 shrink-0 rounded-xl"
                              >
                                <span className="w-5 h-5 rounded-md bg-brand-900 dark:bg-gold-400 text-[#FFCB15] dark:text-brand-950 flex items-center justify-center">
                                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                                </span>
                              </button>
                              <span className="flex-1 min-w-0 text-[15px] line-through text-stone-500 dark:text-stone-400 break-words">
                                {it.text}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSheetItem(it.id)}
                                aria-label={`Remove ${it.text}`}
                                className="-mr-2 min-w-[44px] min-h-[44px] flex items-center justify-center text-stone-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-xl shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <textarea
                  rows={7}
                  maxLength={TODO_CARD_BODY_MAX}
                  value={cardSheet.body}
                  onChange={(e) =>
                    setCardSheet((prev) => (prev ? { ...prev, body: e.target.value } : prev))
                  }
                  placeholder="Write your note..."
                  aria-label="Note content"
                  className="w-full px-3.5 py-3 text-sm leading-relaxed bg-white/85 dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-2xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y"
                />
              )}
            </div>

            {/* Footer action bar */}
            <div className="px-4 sm:px-5 py-3 border-t border-black/10 dark:border-white/10 flex items-center justify-between gap-2">
              {cardSheet.id ? (
                <button
                  type="button"
                  disabled={savingCard}
                  onClick={() => void handleDeleteCardFromSheet()}
                  className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-medium transition-colors ${
                    confirmDeleteCard
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'text-stone-600 dark:text-stone-300 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{confirmDeleteCard ? 'Confirm delete' : 'Delete'}</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={savingCard}
                  onClick={() => void handleSaveCardSheet(false)}
                  className="min-h-[44px] px-4 rounded-full text-sm font-semibold text-gold-300 bg-brand-900 hover:bg-brand-800 dark:bg-[#223250] dark:hover:bg-[#2C4064] disabled:opacity-50 transition-colors"
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={savingCard}
                  onClick={() => void handleSaveCardSheet(true)}
                  className="min-h-[44px] px-4 rounded-full text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 dark:bg-gold-400 dark:hover:bg-gold-300 dark:text-brand-950 disabled:opacity-50 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Rename / Recolour / Delete List Sheet */}
      {listSheet.open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={listSheet.editingListId ? 'Edit list' : 'Create new list'}
        >
          <div
            className="fixed inset-0 bg-stone-950/55 backdrop-blur-[1px]"
            onClick={closeListSheet}
            aria-hidden="true"
          />
          <form
            onSubmit={handleSaveList}
            className="relative z-10 w-full sm:max-w-md bg-[#FDFBF5] dark:bg-[#111A2B] border border-[#E6DFCC] dark:border-[#283A5C] rounded-t-3xl sm:rounded-3xl p-5 pb-[max(1.25rem,var(--safe-bottom))] space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-extrabold text-brand-900 dark:text-stone-50">
                {listSheet.editingListId ? 'Edit list' : 'New list'}
              </h2>
              <button
                type="button"
                onClick={closeListSheet}
                aria-label="Close list dialog"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-stone-500 hover:bg-stone-200/70 dark:hover:bg-[#223250]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="todo-list-name"
                className="block text-xs font-semibold text-stone-600 dark:text-stone-300"
              >
                List name
              </label>
              <input
                ref={listNameInputRef}
                id="todo-list-name"
                type="text"
                required
                maxLength={TODO_LIST_NAME_MAX}
                value={listSheet.name}
                onChange={(e) => setListSheet((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. Home Errands, Kids Stuff"
                className="w-full px-3.5 min-h-[44px] text-sm bg-white dark:bg-[#152036] border border-[#DAD1BA] dark:border-[#33486E] rounded-xl text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-stone-600 dark:text-stone-300">
                List colour
              </span>
              <div className="flex flex-wrap gap-2">
                {TODO_COLORS.map((c) => {
                  const selected = listSheet.color === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setListSheet((prev) => ({ ...prev, color: c.id }))}
                      aria-label={c.label}
                      title={c.label}
                      className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-full border text-xs font-medium transition-colors ${
                        selected
                          ? `${c.pillActiveClass} ring-2 ring-brand-700/40 dark:ring-gold-400/50 font-semibold`
                          : 'bg-white dark:bg-[#152036] border-[#E6DFCC] dark:border-[#283A5C] text-stone-700 dark:text-stone-300'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: c.dotHex }}
                      />
                      <span>{c.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Private list switch (hide from Show Hub) */}
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-[#152036] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl">
              <div className="flex items-start gap-2.5 min-w-0">
                <EyeOff
                  aria-hidden="true"
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    listSheet.isPrivate
                      ? 'text-brand-700 dark:text-gold-400'
                      : 'text-stone-400 dark:text-stone-500'
                  }`}
                />
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 block">
                    Private list
                  </span>
                  <span className="text-[11px] text-stone-500 dark:text-stone-400 block">
                    Flagged to hide this list and its cards on Show Hub.
                  </span>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={listSheet.isPrivate}
                aria-label="Private list"
                onClick={() =>
                  setListSheet((prev) => ({ ...prev, isPrivate: !prev.isPrivate }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                  listSheet.isPrivate
                    ? 'bg-brand-700 dark:bg-gold-500'
                    : 'bg-stone-300 dark:bg-[#2B3D5E]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#0D1422] shadow-sm transition-transform ${
                    listSheet.isPrivate ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="pt-2 border-t border-[#E6DFCC] dark:border-[#223250] flex items-center justify-between gap-2">
              {listSheet.editingListId ? (
                <button
                  type="button"
                  disabled={savingList}
                  onClick={() => void handleDeleteActiveList()}
                  className={`inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl text-sm font-medium transition-colors ${
                    confirmDeleteList
                      ? 'bg-rose-600 text-white hover:bg-rose-700'
                      : 'text-stone-600 dark:text-stone-300 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  <span>
                    {confirmDeleteList
                      ? `Delete list & ${cardCountByListId.get(listSheet.editingListId) ?? 0} cards`
                      : 'Delete list'}
                  </span>
                </button>
              ) : (
                <span />
              )}

              <button
                type="submit"
                disabled={savingList || !listSheet.name.trim()}
                className="min-h-[44px] px-5 rounded-full text-sm font-semibold text-brand-950 bg-[#FFCB15] hover:bg-[#f2be00] disabled:opacity-50 transition-colors"
              >
                {savingList ? 'Saving...' : listSheet.editingListId ? 'Save list' : 'Create list'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
