/**
 * Fetch utilities with bounded timeouts, external AbortSignal forwarding,
 * and offline / timeout classification so async requests never hang indefinitely.
 */

import { getCachedNativeNetworkConnected } from '../lib/nativePlatform';

export class FetchTimeoutError extends Error {
  constructor(message = 'The request timed out. Please try again.') {
    super(message);
    this.name = 'FetchTimeoutError';
  }
}

export class OfflineError extends Error {
  constructor(message = 'You appear to be offline. Reconnect and try again.') {
    super(message);
    this.name = 'OfflineError';
  }
}

export function isNavigatorOffline(): boolean {
  const nativeConnected = getCachedNativeNetworkConnected();
  if (nativeConnected === false) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return false;
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 20_000,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (isNavigatorOffline()) {
    throw new OfflineError();
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  const sourceSignal = externalSignal ?? init.signal ?? undefined;
  if (sourceSignal) {
    if (sourceSignal.aborted) {
      controller.abort();
    } else {
      sourceSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timerId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new FetchTimeoutError();
    }
    if (sourceSignal?.aborted) {
      throw err instanceof Error ? err : new DOMException('Aborted', 'AbortError');
    }
    if (isNavigatorOffline()) {
      throw new OfflineError();
    }
    throw err;
  } finally {
    window.clearTimeout(timerId);
    if (sourceSignal) {
      sourceSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function describeNetworkError(err: unknown, fallback: string): string {
  if (err instanceof OfflineError || isNavigatorOffline()) {
    return 'You appear to be offline. Reconnect to the internet and try again.';
  }
  if (err instanceof FetchTimeoutError) {
    return 'Request timed out — please check your connection and try again.';
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return fallback;
}
