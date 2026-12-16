import { Capacitor } from '@capacitor/core';

export const DEFAULT_API_BASE_URL =
  'https://ais-pre-k7hhp4qmeflt4amcgugvo7-561157341283.europe-west2.run.app';

function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

export function getApiBaseUrl(): string {
  const configured = normalizeBaseUrl(
    import.meta.env.VITE_API_BASE_URL as string | undefined
  );
  if (configured) return configured;
  if (Capacitor.isNativePlatform()) {
    return DEFAULT_API_BASE_URL;
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}
