import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App } from '@capacitor/app';
import {
  Camera,
  CameraDirection,
  EncodingType,
  MediaTypeSelection,
  type MediaResult,
} from '@capacitor/camera';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Network, type ConnectionStatus } from '@capacitor/network';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SocialLogin } from '@capgo/capacitor-social-login';
import firebaseConfig from '../../firebase-applet-config.json';
import { GOOGLE_CALENDAR_SCOPES } from './firebase';

let cachedNativeConnected: boolean | null = null;
let splashHidden = false;
let socialLoginInitPromise: Promise<void> | null = null;

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getNativePlatformName(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

export function getCachedNativeNetworkConnected(): boolean | null {
  return cachedNativeConnected;
}

export function setCachedNativeNetworkConnected(connected: boolean): void {
  cachedNativeConnected = connected;
}

export async function syncNativeStatusBar(theme: 'light' | 'dark'): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await StatusBar.setStyle({
      style: theme === 'dark' ? Style.Dark : Style.Light,
    });
  } catch {
    // ignore unsupported status bar style calls
  }
  try {
    await StatusBar.setBackgroundColor({
      color: theme === 'dark' ? '#0D1422' : '#FDFBF5',
    });
  } catch {
    // Android 15+ uses edge-to-edge and throws on setBackgroundColor
  }
}

export async function hideNativeSplashScreen(): Promise<void> {
  if (splashHidden || !isNativePlatform()) return;
  splashHidden = true;
  try {
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // ignore if splash already dismissed
  }
}

export async function triggerHaptic(
  kind: 'light' | 'medium' | 'success' | 'warning' = 'light'
): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    if (kind === 'success') {
      await Haptics.notification({ type: NotificationType.Success });
    } else if (kind === 'warning') {
      await Haptics.notification({ type: NotificationType.Warning });
    } else if (kind === 'medium') {
      await Haptics.impact({ style: ImpactStyle.Medium });
    } else {
      await Haptics.impact({ style: ImpactStyle.Light });
    }
  } catch {
    // ignore haptics unavailability
  }
}

export async function getNativeNetworkConnected(): Promise<boolean> {
  if (!isNativePlatform()) {
    return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  }
  try {
    const status = await Network.getStatus();
    cachedNativeConnected = status.connected;
    return status.connected;
  } catch {
    return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  }
}

export function subscribeNativeNetwork(
  onChange: (connected: boolean, status?: ConnectionStatus) => void
): () => void {
  let listenerHandle: PluginListenerHandle | null = null;
  let cancelled = false;

  const handleWindowOnline = () => {
    cachedNativeConnected = true;
    onChange(true);
  };
  const handleWindowOffline = () => {
    cachedNativeConnected = false;
    onChange(false);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleWindowOnline);
    window.addEventListener('offline', handleWindowOffline);
  }

  if (isNativePlatform()) {
    void Network.getStatus()
      .then((status) => {
        if (cancelled) return;
        cachedNativeConnected = status.connected;
        onChange(status.connected, status);
      })
      .catch(() => {});

    void Network.addListener('networkStatusChange', (status) => {
      if (cancelled) return;
      cachedNativeConnected = status.connected;
      onChange(status.connected, status);
    })
      .then((handle) => {
        if (cancelled) {
          void handle.remove();
        } else {
          listenerHandle = handle;
        }
      })
      .catch(() => {});
  }

  return () => {
    cancelled = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleWindowOnline);
      window.removeEventListener('offline', handleWindowOffline);
    }
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
    }
  };
}

export function registerNativeBackButton(handler: () => boolean): () => void {
  if (!isNativePlatform()) {
    return () => {};
  }
  let listenerHandle: PluginListenerHandle | null = null;
  let cancelled = false;

  void App.addListener('backButton', ({ canGoBack }) => {
    const handled = handler();
    if (handled) return;
    if (canGoBack && typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
      return;
    }
    void App.minimizeApp().catch(() => {});
  })
    .then((handle) => {
      if (cancelled) {
        void handle.remove();
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => {});
    }
  };
}

async function mediaResultToFile(result: MediaResult, fallbackName: string): Promise<File> {
  const format = (result.metadata?.format || 'jpeg').toLowerCase();
  const isPng = format === 'png';
  const ext = isPng ? 'png' : 'jpg';
  const mime = isPng ? 'image/png' : 'image/jpeg';
  const filename = `${fallbackName}.${ext}`;

  const sourceUrl =
    result.webPath ||
    (result.uri ? Capacitor.convertFileSrc(result.uri) : '') ||
    (result.thumbnail ? `data:${mime};base64,${result.thumbnail}` : '');

  if (!sourceUrl) {
    throw new Error('Could not read the captured photo.');
  }

  const response = await fetch(sourceUrl);
  if (!response.ok) {
    throw new Error('Could not load the captured photo from the device.');
  }
  const blob = await response.blob();
  return new File([blob], filename, { type: blob.type || mime });
}

function isCameraCancelledError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message || '').toLowerCase() : '';
  return (
    code === 'OS-PLUG-CAMR-0006' ||
    code === 'OS-PLUG-CAMR-0020' ||
    msg.includes('cancel') ||
    msg.includes('user cancelled')
  );
}

export async function captureNativePhotoFile(prefix = 'letter-scan'): Promise<File | null> {
  if (!isNativePlatform()) return null;

  const perms = await Camera.checkPermissions().catch(() => null);
  if (perms && perms.camera !== 'granted') {
    const requested = await Camera.requestPermissions({ permissions: ['camera'] }).catch(() => null);
    if (requested && requested.camera === 'denied') {
      throw new Error(
        'Camera access was denied. Allow Camera permission in Android App Settings or choose a photo instead.'
      );
    }
  }

  try {
    const media = await Camera.takePhoto({
      quality: 90,
      correctOrientation: true,
      encodingType: EncodingType.JPEG,
      saveToGallery: false,
      editable: 'no',
      cameraDirection: CameraDirection.Rear,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    return await mediaResultToFile(media, `${prefix}-${stamp}`);
  } catch (err) {
    if (isCameraCancelledError(err)) {
      return null;
    }
    throw err;
  }
}

export async function pickNativeGalleryPhotos(multiple = false): Promise<File[]> {
  if (!isNativePlatform()) return [];
  try {
    const selected = await Camera.chooseFromGallery({
      mediaType: MediaTypeSelection.Photo,
      allowMultipleSelection: multiple,
      quality: 90,
      correctOrientation: true,
      limit: multiple ? 5 : 1,
    });
    const files: File[] = [];
    for (let i = 0; i < selected.results.length; i++) {
      const item = selected.results[i];
      const file = await mediaResultToFile(item, `photo-${Date.now()}-${i + 1}`);
      files.push(file);
    }
    return files;
  } catch (err) {
    if (isCameraCancelledError(err)) {
      return [];
    }
    throw err;
  }
}

export function getGoogleWebClientId(): string {
  const envClientId = (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined)?.trim();
  if (envClientId) return envClientId;
  return (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
}

async function ensureSocialLoginInitialized(): Promise<void> {
  if (!isNativePlatform()) return;
  if (socialLoginInitPromise) return socialLoginInitPromise;

  const webClientId = getGoogleWebClientId();
  if (!webClientId) {
    throw new Error('Missing Google Web Client ID configuration for Android Sign-In.');
  }

  socialLoginInitPromise = SocialLogin.initialize({
    google: {
      webClientId,
      mode: 'online',
      skipAuthOnlyAuthorizationAfterSignIn: true,
    },
  }).catch((err) => {
    socialLoginInitPromise = null;
    throw err;
  });

  return socialLoginInitPromise;
}

export interface NativeGoogleSignInResult {
  idToken: string | null;
  accessToken: string | null;
  email: string | null;
  name: string | null;
}

export async function signInWithNativeGoogle(options?: {
  includeCalendarScopes?: boolean;
}): Promise<NativeGoogleSignInResult> {
  await ensureSocialLoginInitialized();
  const loginOptions: {
    scopes?: string[];
    style: 'standard' | 'bottom';
    filterByAuthorizedAccounts: boolean;
    autoSelectEnabled: boolean;
    forceRefreshToken: boolean;
  } = {
    style: 'standard',
    filterByAuthorizedAccounts: false,
    autoSelectEnabled: false,
    forceRefreshToken: Boolean(options?.includeCalendarScopes),
  };

  if (options?.includeCalendarScopes) {
    loginOptions.scopes = ['email', 'profile', ...GOOGLE_CALENDAR_SCOPES];
  }

  const response = await SocialLogin.login({
    provider: 'google',
    options: loginOptions,
  });

  const result = response.result;
  if (result.responseType !== 'online') {
    throw new Error('Unexpected offline auth response from native Google Sign-In.');
  }

  return {
    idToken: result.idToken || null,
    accessToken: result.accessToken?.token || null,
    email: result.profile?.email || null,
    name: result.profile?.name || null,
  };
}

export async function signOutNativeGoogle(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await ensureSocialLoginInitialized();
    await SocialLogin.logout({ provider: 'google' });
  } catch {
    // ignore native sign-out cleanup errors
  }
}
