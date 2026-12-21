import { waitForPendingWrites } from 'firebase/firestore';
import {
  db,
  formatFirestoreUserError,
  isClientCurrentlyOffline,
  isFirestoreQuotaError,
  testConnection,
} from './firebase';

const QUEUE_STORAGE_KEY = 'rememberthings_offline_queue_v1';
const LAST_SYNC_STORAGE_KEY = 'rememberthings_last_sync_at_v1';
const HOUSEHOLD_POINTER_PREFIX = 'rememberthings_last_household_v1_';
const OFFLINE_LETTERS_STATS_PREFIX = 'rememberthings_offline_letters_v1_';

export type StoredHouseholdRoot = 'families' | 'households';

export interface StoredHouseholdPointer {
  householdId: string;
  root: StoredHouseholdRoot;
  savedAt: number;
}

export interface OfflineLetterStats {
  totalLetters: number;
  metadataCachedCount: number;
  fullPagesCachedCount: number;
  updatedAt: number;
}

export interface OfflineSyncItem {
  id: string;
  kind: 'letter_ai_scan' | 'firestore_write';
  label: string;
  createdAt: number;
  letterId?: string;
}

type QueueListener = (items: OfflineSyncItem[]) => void;
type DelayedWriteErrorHandler = (label: string, message: string) => void;

const listeners = new Set<QueueListener>();
let delayedWriteErrorHandler: DelayedWriteErrorHandler | null = null;
let lastOfflineWriteToastAt = 0;

export function setOfflineWriteErrorHandler(handler: DelayedWriteErrorHandler | null): void {
  delayedWriteErrorHandler = handler;
}

export function shouldShowOfflineSaveToast(throttleMs = 4000): boolean {
  const now = Date.now();
  if (now - lastOfflineWriteToastAt < throttleMs) return false;
  lastOfflineWriteToastAt = now;
  return true;
}

function readQueue(): OfflineSyncItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineSyncItem =>
        Boolean(item) && typeof item.id === 'string' && typeof item.label === 'string'
    );
  } catch {
    return [];
  }
}

function writeQueue(items: OfflineSyncItem[]): void {
  if (typeof window === 'undefined') return;
  const trimmed = items.slice(-40);
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
  listeners.forEach((fn) => fn(trimmed));
}

export function getOfflineQueue(): OfflineSyncItem[] {
  return readQueue();
}

export function enqueueOfflineSyncItem(item: Omit<OfflineSyncItem, 'createdAt'>): void {
  const current = readQueue().filter((existing) => existing.id !== item.id);
  current.push({ ...item, createdAt: Date.now() });
  writeQueue(current);
}

export function removeOfflineSyncItem(id: string): void {
  const current = readQueue();
  const next = current.filter((item) => item.id !== id);
  if (next.length !== current.length) {
    writeQueue(next);
  }
}

export function clearOfflineSyncQueue(): void {
  writeQueue([]);
}

export function clearOfflineFirestoreWrites(): void {
  const current = readQueue();
  const next = current.filter((item) => item.kind !== 'firestore_write');
  if (next.length !== current.length) {
    writeQueue(next);
  }
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markSyncCompleted(): number {
  const now = Date.now();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LAST_SYNC_STORAGE_KEY, String(now));
    } catch {
      // ignore storage errors
    }
  }
  return now;
}

export function getLastSyncTimestamp(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_SYNC_STORAGE_KEY);
    if (!raw) return null;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : null;
  } catch {
    return null;
  }
}

export function saveLastHouseholdPointer(
  uid: string,
  householdId: string,
  root: StoredHouseholdRoot
): void {
  if (typeof window === 'undefined' || !uid || !householdId) return;
  try {
    const payload: StoredHouseholdPointer = {
      householdId,
      root,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(`${HOUSEHOLD_POINTER_PREFIX}${uid}`, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function readLastHouseholdPointer(uid: string): StoredHouseholdPointer | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${HOUSEHOLD_POINTER_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredHouseholdPointer>;
    if (
      typeof parsed?.householdId === 'string' &&
      parsed.householdId.trim().length > 0 &&
      (parsed.root === 'families' || parsed.root === 'households')
    ) {
      return {
        householdId: parsed.householdId.trim(),
        root: parsed.root,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearLastHouseholdPointer(uid: string): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.removeItem(`${HOUSEHOLD_POINTER_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

export function saveOfflineLetterStats(householdId: string, stats: OfflineLetterStats): void {
  if (typeof window === 'undefined' || !householdId) return;
  try {
    window.localStorage.setItem(`${OFFLINE_LETTERS_STATS_PREFIX}${householdId}`, JSON.stringify(stats));
  } catch {
    // ignore storage errors
  }
}

export function readOfflineLetterStats(householdId: string): OfflineLetterStats | null {
  if (typeof window === 'undefined' || !householdId) return null;
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_LETTERS_STATS_PREFIX}${householdId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineLetterStats>;
    if (typeof parsed?.totalLetters !== 'number') return null;
    return {
      totalLetters: Math.max(0, parsed.totalLetters),
      metadataCachedCount: Math.max(0, Number(parsed.metadataCachedCount) || 0),
      fullPagesCachedCount: Math.max(0, Number(parsed.fullPagesCachedCount) || 0),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export const OFFLINE_SAVED_TOAST = 'Saved offline — will sync automatically when online';
export const QUOTA_SAVED_TOAST = 'Cloud quota reached — saved locally to sync when quota resets';

export interface CommitFirestoreWriteOptions {
  id?: string;
  label: string;
  timeoutMs?: number;
  onQueuedOffline?: () => void;
  onQuotaExceeded?: (error: unknown) => Promise<void> | void;
}

/**
 * Wraps a Firestore mutation promise so UI actions never hang while offline
 * or on a dead mobile connection, and cleanly fall back to local queueing if
 * Firestore's daily quota is reached.
 */
export async function commitFirestoreWrite(
  writePromise: Promise<void>,
  options: CommitFirestoreWriteOptions
): Promise<{ queuedOffline: boolean; queuedQuota?: boolean }> {
  const itemId = options.id || `write-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const timeoutMs = options.timeoutMs ?? 4500;
  let queued = false;
  let settled = false;

  const trackBackgroundSettlement = () => {
    writePromise
      .then(() => {
        if (queued) {
          removeOfflineSyncItem(itemId);
          markSyncCompleted();
        }
      })
      .catch((error) => {
        if (queued) {
          removeOfflineSyncItem(itemId);
          if (isFirestoreQuotaError(error) && options.onQuotaExceeded) {
            void Promise.resolve(options.onQuotaExceeded(error));
            return;
          }
          const msg = formatFirestoreUserError(
            error,
            `Could not sync "${options.label}" after reconnecting.`
          );
          delayedWriteErrorHandler?.(options.label, msg);
        }
      });
  };

  if (isClientCurrentlyOffline()) {
    queued = true;
    enqueueOfflineSyncItem({ id: itemId, kind: 'firestore_write', label: options.label });
    options.onQueuedOffline?.();
    trackBackgroundSettlement();
    return { queuedOffline: true };
  }

  return new Promise<{ queuedOffline: boolean; queuedQuota?: boolean }>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      queued = true;
      enqueueOfflineSyncItem({ id: itemId, kind: 'firestore_write', label: options.label });
      options.onQueuedOffline?.();
      trackBackgroundSettlement();
      resolve({ queuedOffline: true });
    }, timeoutMs);

    writePromise
      .then(() => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        markSyncCompleted();
        resolve({ queuedOffline: false });
      })
      .catch((error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (isFirestoreQuotaError(error) && options.onQuotaExceeded) {
          void Promise.resolve(options.onQuotaExceeded(error))
            .then(() => resolve({ queuedOffline: true, queuedQuota: true }))
            .catch(() => reject(error));
          return;
        }
        reject(error);
      });
  });
}

export async function reconcileOnReconnect(opts?: {
  skipProbe?: boolean;
}): Promise<'ok' | 'offline' | 'quota' | 'error'> {
  if (isClientCurrentlyOffline()) return 'offline';
  const status = opts?.skipProbe ? 'ok' : await testConnection();
  if (status === 'quota' || status === 'offline') {
    return status;
  }
  try {
    await Promise.race([
      waitForPendingWrites(db),
      new Promise<void>((_, reject) =>
        window.setTimeout(() => reject(new Error('Sync timed out')), 12_000)
      ),
    ]);
    clearOfflineFirestoreWrites();
    markSyncCompleted();
    return 'ok';
  } catch (error) {
    if (isFirestoreQuotaError(error)) return 'quota';
    // Keep queued items so the user can see pending sync state until writes confirm
    return 'error';
  }
}
