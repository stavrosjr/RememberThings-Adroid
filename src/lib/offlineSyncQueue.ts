import { testConnection } from './firebase';

const QUEUE_STORAGE_KEY = 'rememberthings_offline_queue_v1';
const LAST_SYNC_STORAGE_KEY = 'rememberthings_last_sync_at_v1';

export interface OfflineSyncItem {
  id: string;
  kind: 'letter_ai_scan' | 'firestore_write';
  label: string;
  createdAt: number;
  letterId?: string;
}

type QueueListener = (items: OfflineSyncItem[]) => void;
const listeners = new Set<QueueListener>();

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
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items.slice(-25)));
  } catch {
    // ignore storage errors
  }
  listeners.forEach((fn) => fn(items));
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

export async function reconcileOnReconnect(): Promise<void> {
  await testConnection();
  markSyncCompleted();
}
