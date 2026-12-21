import type {
  AppointmentLetter,
  BinScheduleCacheDoc,
  FamilyEvent,
  FamilyProfile,
  Household,
  HouseholdAccessMember,
  ReminderNote,
  SchoolTimetable,
  WorkRotaConfig,
} from '../types';

export type CacheHouseholdRoot = 'families' | 'households';

export const SERVER_TIMESTAMP_SENTINEL = '__RT_SERVER_TIMESTAMP__';

export interface HouseholdSnapshot {
  householdId: string;
  householdRoot: CacheHouseholdRoot;
  household: Household | null;
  accessMembers: HouseholdAccessMember[];
  profiles: FamilyProfile[];
  events: FamilyEvent[];
  reminders: ReminderNote[];
  timetables: SchoolTimetable[];
  workRotas: WorkRotaConfig[];
  binSchedule: BinScheduleCacheDoc | null;
  letterMetadata: AppointmentLetter[];
  lettersSyncedAt: number | null;
  savedAt: number;
}

export interface PendingWriteOp {
  kind: 'set' | 'update' | 'delete';
  path: string;
  data?: Record<string, unknown>;
}

export interface PendingMutation {
  id: string;
  householdId: string;
  label: string;
  createdAt: number;
  ops: PendingWriteOp[];
}

const IDB_NAME = 'rememberthings_cache_v1';
const IDB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';
const STORE_MUTATIONS = 'mutations';

const LS_SNAPSHOT_PREFIX = 'rememberthings_snapshot_v1_';
const LS_MUTATIONS_KEY = 'rememberthings_pending_mutations_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
          db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'householdId' });
        }
        if (!db.objectStoreNames.contains(STORE_MUTATIONS)) {
          db.createObjectStore(STORE_MUTATIONS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function stripLetterImages(letters: AppointmentLetter[]): AppointmentLetter[] {
  return letters.map((l) => ({
    ...l,
    imageDataUrl: '',
  }));
}

export function hydrateFirestorePayload(
  data: Record<string, unknown>,
  serverTsFactory: () => unknown
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data)) {
    if (val === SERVER_TIMESTAMP_SENTINEL) {
      out[key] = serverTsFactory();
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? hydrateFirestorePayload(item as Record<string, unknown>, serverTsFactory)
          : item
      );
    } else if (val && typeof val === 'object') {
      out[key] = hydrateFirestorePayload(val as Record<string, unknown>, serverTsFactory);
    } else {
      out[key] = val;
    }
  }
  return out;
}

export async function readHouseholdSnapshot(
  householdId: string
): Promise<HouseholdSnapshot | null> {
  if (!householdId) return null;
  const db = await openCacheDb();
  if (db) {
    try {
      const record = await new Promise<HouseholdSnapshot | null>((resolve) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
        const req = tx.objectStore(STORE_SNAPSHOTS).get(householdId);
        req.onsuccess = () => resolve((req.result as HouseholdSnapshot | undefined) ?? null);
        req.onerror = () => resolve(null);
      });
      if (record) return record;
    } catch {
      // fall back to localStorage
    }
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${LS_SNAPSHOT_PREFIX}${householdId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HouseholdSnapshot>;
    if (!parsed || parsed.householdId !== householdId) return null;
    return {
      householdId,
      householdRoot: parsed.householdRoot === 'households' ? 'households' : 'families',
      household: parsed.household ?? null,
      accessMembers: Array.isArray(parsed.accessMembers) ? parsed.accessMembers : [],
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      timetables: Array.isArray(parsed.timetables) ? parsed.timetables : [],
      workRotas: Array.isArray(parsed.workRotas) ? parsed.workRotas : [],
      binSchedule: parsed.binSchedule ?? null,
      letterMetadata: Array.isArray(parsed.letterMetadata)
        ? stripLetterImages(parsed.letterMetadata)
        : [],
      lettersSyncedAt: typeof parsed.lettersSyncedAt === 'number' ? parsed.lettersSyncedAt : null,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function writeHouseholdSnapshot(snapshot: HouseholdSnapshot): Promise<void> {
  if (!snapshot.householdId) return;
  const cleanSnapshot: HouseholdSnapshot = {
    ...snapshot,
    letterMetadata: stripLetterImages(snapshot.letterMetadata),
  };

  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
        tx.objectStore(STORE_SNAPSHOTS).put(cleanSnapshot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    } catch {
      // fall through to localStorage fallback
    }
  }

  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${LS_SNAPSHOT_PREFIX}${cleanSnapshot.householdId}`,
      JSON.stringify(cleanSnapshot)
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function clearHouseholdSnapshot(householdId: string): Promise<void> {
  if (!householdId) return;
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
        tx.objectStore(STORE_SNAPSHOTS).delete(householdId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`${LS_SNAPSHOT_PREFIX}${householdId}`);
    } catch {
      // ignore
    }
  }
}

function readLocalStorageMutations(): PendingMutation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LS_MUTATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is PendingMutation =>
        Boolean(m) &&
        typeof m.id === 'string' &&
        typeof m.householdId === 'string' &&
        Array.isArray(m.ops)
    );
  } catch {
    return [];
  }
}

function writeLocalStorageMutations(list: PendingMutation[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LS_MUTATIONS_KEY, JSON.stringify(list.slice(-80)));
  } catch {
    // ignore storage quota errors
  }
}

export async function readPendingMutations(householdId?: string): Promise<PendingMutation[]> {
  let list: PendingMutation[] = [];
  const db = await openCacheDb();
  if (db) {
    try {
      list = await new Promise<PendingMutation[]>((resolve) => {
        const tx = db.transaction(STORE_MUTATIONS, 'readonly');
        const req = tx.objectStore(STORE_MUTATIONS).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as PendingMutation[]) : []);
        req.onerror = () => resolve([]);
      });
    } catch {
      list = readLocalStorageMutations();
    }
  } else {
    list = readLocalStorageMutations();
  }

  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  return householdId ? sorted.filter((m) => m.householdId === householdId) : sorted;
}

export async function enqueuePendingMutation(
  mutation: PendingMutation
): Promise<PendingMutation[]> {
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
        tx.objectStore(STORE_MUTATIONS).put(mutation);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return readPendingMutations(mutation.householdId);
    } catch {
      // fall back to localStorage
    }
  }

  const existing = readLocalStorageMutations().filter((m) => m.id !== mutation.id);
  existing.push(mutation);
  writeLocalStorageMutations(existing);
  return existing
    .filter((m) => m.householdId === mutation.householdId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export async function removePendingMutation(
  id: string,
  householdId?: string
): Promise<PendingMutation[]> {
  const db = await openCacheDb();
  if (db) {
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
        tx.objectStore(STORE_MUTATIONS).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      return readPendingMutations(householdId);
    } catch {
      // fall back to localStorage
    }
  }

  const next = readLocalStorageMutations().filter((m) => m.id !== id);
  writeLocalStorageMutations(next);
  return (householdId ? next.filter((m) => m.householdId === householdId) : next).sort(
    (a, b) => a.createdAt - b.createdAt
  );
}

export async function clearPendingMutations(householdId?: string): Promise<void> {
  const db = await openCacheDb();
  if (db) {
    try {
      if (!householdId) {
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
          tx.objectStore(STORE_MUTATIONS).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } else {
        const all = await readPendingMutations(householdId);
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
          const store = tx.objectStore(STORE_MUTATIONS);
          for (const item of all) store.delete(item.id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    } catch {
      // ignore
    }
  }

  const remaining = householdId
    ? readLocalStorageMutations().filter((m) => m.householdId !== householdId)
    : [];
  writeLocalStorageMutations(remaining);
}
