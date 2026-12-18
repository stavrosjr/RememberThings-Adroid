import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  getCachedNativeNetworkConnected,
  isNativePlatform,
  subscribeNativeNetwork,
} from './nativePlatform';

const app = initializeApp(firebaseConfig);

function createFirestoreDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreDb();
export const auth = getAuth(app);
export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.acls',
  'https://www.googleapis.com/auth/calendar.acls.readonly',
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.calendarlist',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.calendars',
  'https://www.googleapis.com/auth/calendar.calendars.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.freebusy',
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.events.owned.readonly',
  'https://www.googleapis.com/auth/calendar.events.public.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.settings.readonly',
] as const;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const googleCalendarProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_CALENDAR_SCOPES) {
  googleCalendarProvider.addScope(scope);
}
googleCalendarProvider.setCustomParameters({ prompt: 'select_account' });

// Security: store OAuth access token in memory only (never localStorage/sessionStorage).
let cachedGoogleAccessToken: string | null = null;

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export function setGoogleAccessToken(token: string | null): void {
  cachedGoogleAccessToken = token && token.trim() ? token : null;
}

export function clearGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreUserError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  let detail = trimmed;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        detail = parsed.error.trim();
      } else {
        return fallback;
      }
    } catch {
      return fallback;
    }
  }

  const lower = detail.toLowerCase();
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied') || lower.includes('permission_denied')) {
    return 'You do not currently have permission to save this change. Please sign out and back in, or check your household access.';
  }
  if (lower.includes('no document to update') || lower.includes('not-found') || lower.includes('not_found')) {
    return 'This item could not be found. Refresh and try again.';
  }
  if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
    return 'Could not reach the cloud database right now. Check your connection and try again.';
  }
  return detail.length > 220 ? fallback : detail;
}

let offlineRetryRegistered = false;

function scheduleOnlineConnectionCheck(): void {
  if (offlineRetryRegistered || typeof window === 'undefined') return;
  offlineRetryRegistered = true;
  if (isNativePlatform()) {
    const unsub = subscribeNativeNetwork((connected) => {
      if (!connected) return;
      offlineRetryRegistered = false;
      unsub();
      void testConnection();
    });
    return;
  }
  window.addEventListener(
    'online',
    () => {
      offlineRetryRegistered = false;
      void testConnection();
    },
    { once: true }
  );
}

export function isClientCurrentlyOffline(): boolean {
  const nativeConn = getCachedNativeNetworkConnected();
  if (nativeConn === false) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

export async function testConnection(): Promise<void> {
  if (isClientCurrentlyOffline()) {
    scheduleOnlineConnectionCheck();
    return;
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        scheduleOnlineConnectionCheck();
        return;
      }
      console.error('Please check your Firebase configuration: the Firestore client is offline.');
    }
  }
}

void testConnection();
