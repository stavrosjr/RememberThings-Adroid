import { LIMITS, PATTERNS, type AppointmentLetter, type LetterCategory } from '../types';

export const ALLOWED_LETTER_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

/** Max upload size for PDFs (sent directly to OCR endpoint). */
export const MAX_LETTER_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB

/** Max local photo size (decoded & shrunk in the browser before OCR/sync). */
export const MAX_LETTER_IMAGE_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

/**
 * Returns true on phones / touch devices / low-memory browsers where large
 * synchronous canvas encodes and raw camera buffers commonly trigger tab crashes.
 */
export function isMobileConstrainedDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
    return true;
  }
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const smallViewport = window.innerWidth < 768;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return coarsePointer || smallViewport || mobileUA;
}

/**
 * Maximum long-edge pixels for decoded scan canvases.
 * 880 px keeps A4 letter text sharp for OCR while slashing raw RGBA RAM (~3 MB vs ~10+ MB).
 */
export function getRecommendedScanMaxDim(): number {
  return isMobileConstrainedDevice() ? 880 : 1280;
}

/**
 * Resolves a reliable MIME type for uploaded letters, including Android camera
 * captures where `file.type` is occasionally an empty string.
 */
export function resolveLetterMimeType(file: File): string {
  const rawType = (file.type || '').trim().toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (rawType === 'image/heic' || rawType === 'image/heif') return 'image/heic';
  if (ALLOWED_LETTER_MIME_TYPES.has(rawType)) return rawType;

  const lowerName = (file.name || '').trim().toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) return 'image/heic';

  // Some mobile camera intents return an unnamed JPEG blob with an empty type
  if (!rawType && (!lowerName || !lowerName.includes('.'))) {
    return 'image/jpeg';
  }
  return rawType;
}

export function isUsableCanvas(
  canvas: HTMLCanvasElement | null | undefined
): canvas is HTMLCanvasElement {
  return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
}

/**
 * Releases GPU/RAM backing store held by an HTMLCanvasElement.
 * Critical on iOS Safari and Android Chrome/WebViews where per-tab canvas
 * memory budgets are tightly capped.
 */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

export function isSafeJpegDataUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  if (url.length < 30 || url.length > LIMITS.LETTER_DATA_URL_MAX) return false;
  if (!url.startsWith('data:image/jpeg;base64,')) return false;
  return PATTERNS.JPEG_DATA_URL.test(url);
}

export function estimateDataUrlKB(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  const b64Len = comma >= 0 ? dataUrl.length - comma - 1 : dataUrl.length;
  return Math.max(1, Math.round((b64Len * 3) / 4 / 1024));
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

export async function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('Could not read file contents.'));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('Could not read file contents.'));
    reader.readAsDataURL(file);
  });
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        reject(new Error('Could not encode scanned image.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Could not encode scanned image.'));
    reader.readAsDataURL(blob);
  });
}

async function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob | null> {
  if (!isUsableCanvas(canvas)) return null;
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Low-memory async JPEG compressor using `canvas.toBlob` with 3–4 adaptive steps
 * and main-thread yields between attempts so mobile browsers can garbage-collect.
 * Returns both the Firestore-safe preview data URL and an OCR base64 payload,
 * reusing a single JPEG encode whenever quality is already high enough.
 */
export async function canvasToCompressedJpegWithOcrAsync(
  sourceCanvas: HTMLCanvasElement
): Promise<{ imageDataUrl: string; ocrBase64: string }> {
  if (!isUsableCanvas(sourceCanvas)) {
    throw new Error('Captured photo was empty. Please try taking or selecting the photo again.');
  }

  const maxTargetChars = LIMITS.LETTER_TARGET_DATA_URL_MAX;
  const hardMaxChars = LIMITS.LETTER_DATA_URL_MAX - 10_000;
  // Data URL prefix is 23 chars; base64 inflates bytes by 4/3
  const maxTargetBytes = Math.floor(((maxTargetChars - 32) * 3) / 4);
  const hardMaxBytes = Math.floor(((hardMaxChars - 32) * 3) / 4);
  const maxOcrBytes = 1_200_000; // ~1.2 MB cap for crisp fast OCR upload

  let working: HTMLCanvasElement = sourceCanvas;
  let width = sourceCanvas.width;
  let height = sourceCanvas.height;
  let crispOcrBlob: Blob | null = null;
  let chosenPreviewBlob: Blob | null = null;

  try {
    const passes: Array<{ scale: number; quality: number }> = [
      { scale: 1, quality: 0.8 },
      { scale: 1, quality: 0.56 },
      { scale: 0.78, quality: 0.52 },
      { scale: 0.62, quality: 0.42 },
    ];

    for (let i = 0; i < passes.length; i++) {
      const { scale, quality } = passes[i];
      if (scale < 1) {
        const nextW = Math.max(420, Math.round(sourceCanvas.width * scale));
        const nextH = Math.max(420, Math.round(sourceCanvas.height * scale));
        if (nextW < width || nextH < height) {
          const nextCanvas = document.createElement('canvas');
          nextCanvas.width = nextW;
          nextCanvas.height = nextH;
          const ctx = nextCanvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, nextW, nextH);
            ctx.drawImage(working, 0, 0, nextW, nextH);
            if (working !== sourceCanvas) {
              releaseCanvas(working);
            }
            working = nextCanvas;
            width = nextW;
            height = nextH;
          } else {
            releaseCanvas(nextCanvas);
          }
        }
      }

      const blob = await canvasToJpegBlob(working, quality);
      if (!blob) {
        // Fallback path if a browser returns null from toBlob
        const fallbackUrl = working.toDataURL('image/jpeg', quality);
        if (fallbackUrl.length <= hardMaxChars && isSafeJpegDataUrl(fallbackUrl)) {
          return {
            imageDataUrl: fallbackUrl,
            ocrBase64: fallbackUrl.slice(fallbackUrl.indexOf(',') + 1),
          };
        }
        await yieldToBrowser();
        continue;
      }

      // Preserve the first full-res blob for OCR only if we later have to compress heavily
      if (i === 0 && blob.size <= maxOcrBytes) {
        crispOcrBlob = blob;
      }

      if (blob.size <= maxTargetBytes) {
        chosenPreviewBlob = blob;
        break;
      }

      if (blob.size <= hardMaxBytes && i >= 2) {
        chosenPreviewBlob = blob;
        break;
      }

      if (i === passes.length - 1) {
        chosenPreviewBlob = blob;
      }

      await yieldToBrowser();
    }

    if (!chosenPreviewBlob) {
      throw new Error('Could not compress this scan. Please try again.');
    }

    // One final aggressive shrink only if still over the Firestore hard limit
    if (chosenPreviewBlob.size > hardMaxBytes) {
      const tinyCanvas = drawImageToSizedCanvas(
        working,
        working.width,
        working.height,
        620
      );
      try {
        const tinyBlob = await canvasToJpegBlob(tinyCanvas, 0.36);
        if (tinyBlob) {
          chosenPreviewBlob = tinyBlob;
        }
      } finally {
        releaseCanvas(tinyCanvas);
      }
    }

    const imageDataUrl = await blobToDataUrl(chosenPreviewBlob);
    if (!isSafeJpegDataUrl(imageDataUrl)) {
      throw new Error(
        'Could not compress this scan small enough to sync. Try cropping closer to the text.'
      );
    }

    // Reuse the exact same JPEG for OCR when it wasn't heavily degraded, or on low-RAM phones
    const ocrBase64 =
      !crispOcrBlob || crispOcrBlob === chosenPreviewBlob || isMobileConstrainedDevice()
        ? imageDataUrl.slice(imageDataUrl.indexOf(',') + 1)
        : await fileToBase64(crispOcrBlob);

    return { imageDataUrl, ocrBase64 };
  } finally {
    if (working !== sourceCanvas) {
      releaseCanvas(working);
    }
  }
}

export async function canvasToCompressedJpegAsync(
  sourceCanvas: HTMLCanvasElement
): Promise<string> {
  const { imageDataUrl } = await canvasToCompressedJpegWithOcrAsync(sourceCanvas);
  return imageDataUrl;
}

/**
 * Synchronous fallback retained for compatibility (uses minimal 4-step loop).
 * Prefer `canvasToCompressedJpegAsync` / `canvasToCompressedJpegWithOcrAsync`.
 */
/**
 * Converts a canvas to a lightweight revocable Blob URL for <img> display
 * without holding huge base64 strings on the JS heap.
 */
export async function canvasToBlobUrl(
  sourceCanvas: HTMLCanvasElement,
  maxDim = 680,
  quality = 0.76
): Promise<string> {
  if (!isUsableCanvas(sourceCanvas)) {
    return '';
  }
  const needsScale = Math.max(sourceCanvas.width, sourceCanvas.height) > maxDim;
  const target = needsScale
    ? drawImageToSizedCanvas(sourceCanvas, sourceCanvas.width, sourceCanvas.height, maxDim)
    : sourceCanvas;

  try {
    const blob = await canvasToJpegBlob(target, quality);
    if (blob) {
      return URL.createObjectURL(blob);
    }
    if (!isUsableCanvas(target)) return '';
    return target.toDataURL('image/jpeg', quality);
  } finally {
    if (target !== sourceCanvas) {
      releaseCanvas(target);
    }
  }
}

function drawImageToSizedCanvas(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  maxDim = getRecommendedScanMaxDim()
): HTMLCanvasElement {
  if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight) || naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error('Could not read image dimensions. Please choose a valid JPG, PNG, or WebP photo.');
  }
  const ratio = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight, 1));
  const width = Math.max(1, Math.round(naturalWidth * ratio));
  const height = Math.max(1, Math.round(naturalHeight * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas);
    throw new Error('Browser canvas is unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

/**
 * Reads JPEG/PNG pixel dimensions from only the first 64 KB header slice so we
 * can pick `resizeWidth` vs `resizeHeight` BEFORE decoding a 12–50 MP camera photo.
 */
async function peekImageOrientation(
  file: Blob
): Promise<{ width: number; height: number } | null> {
  try {
    const headSize = Math.min(file.size, 65_536);
    if (headSize < 24) return null;
    const buf = await file.slice(0, headSize).arrayBuffer();
    const view = new DataView(buf);

    // PNG signature: 89 50 4E 47
    if (
      view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a &&
      buf.byteLength >= 24
    ) {
      const width = view.getUint32(16);
      const height = view.getUint32(20);
      if (width > 0 && height > 0) return { width, height };
    }

    // JPEG signature: FF D8
    if (view.getUint16(0) === 0xffd8) {
      let offset = 2;
      let exifSwap = false;
      while (offset + 4 < view.byteLength) {
        if (view.getUint8(offset) !== 0xff) {
          offset++;
          continue;
        }
        const marker = view.getUint8(offset + 1);
        offset += 2;
        if (marker === 0xd8 || marker === 0x01) continue;
        if (marker === 0xd9 || marker === 0xda) break;
        if (offset + 2 > view.byteLength) break;
        const segLen = view.getUint16(offset);
        if (segLen < 2 || offset + segLen > view.byteLength) break;

        // Check EXIF orientation tag (0x0112) inside APP1 for rotated phone shots
        if (marker === 0xe1 && segLen >= 16 && offset + 14 < view.byteLength) {
          if (view.getUint32(offset + 2) === 0x45786966 && view.getUint16(offset + 6) === 0x0000) {
            const tiffStart = offset + 8;
            const little = view.getUint16(tiffStart) === 0x4949;
            const ifdOff = view.getUint32(tiffStart + 4, little);
            const ifdPos = tiffStart + ifdOff;
            if (ifdPos + 2 <= offset + segLen) {
              const entries = Math.min(64, view.getUint16(ifdPos, little));
              for (let e = 0; e < entries; e++) {
                const ep = ifdPos + 2 + e * 12;
                if (ep + 12 > offset + segLen) break;
                if (view.getUint16(ep, little) === 0x0112) {
                  const orientation = view.getUint16(ep + 8, little);
                  exifSwap = orientation >= 5 && orientation <= 8;
                  break;
                }
              }
            }
          }
        }

        // SOF0 / SOF1 / SOF2 frame header contains actual image height & width
        if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 7) {
          const rawH = view.getUint16(offset + 3);
          const rawW = view.getUint16(offset + 5);
          if (rawW > 0 && rawH > 0) {
            return exifSwap ? { width: rawH, height: rawW } : { width: rawW, height: rawH };
          }
        }

        offset += segLen;
      }
    }
  } catch {
    // Ignore malformed headers and fall back safely
  }
  return null;
}

/**
 * Decodes an image file directly into a bounded canvas (`maxDim` px on BOTH axes)
 * using `createImageBitmap` with orientation-aware hardware resize when available
 * so tall portrait 12–50 MP phone camera photos never unpack oversized into RAM.
 */
export async function loadImageFileToCanvas(
  file: Blob,
  maxDim = getRecommendedScanMaxDim()
): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      if (file.size > 250_000) {
        const dims = await peekImageOrientation(file);
        if (dims && dims.height > dims.width) {
          // Tall portrait photo: constrain height so width stays proportionally smaller
          bitmap = await createImageBitmap(file, {
            resizeHeight: maxDim,
            resizeQuality: 'medium',
          });
        } else if (dims && dims.width >= dims.height) {
          bitmap = await createImageBitmap(file, {
            resizeWidth: maxDim,
            resizeQuality: 'medium',
          });
        } else {
          // Unknown aspect ratio: conservative width cap so even 9:16 portrait stays compact
          const safeWidth = Math.max(480, Math.round(maxDim * 0.72));
          bitmap = await createImageBitmap(file, {
            resizeWidth: safeWidth,
            resizeQuality: 'medium',
          });
        }
      } else {
        bitmap = await createImageBitmap(file);
      }

      if (bitmap.width > 0 && bitmap.height > 0) {
        return drawImageToSizedCanvas(bitmap, bitmap.width, bitmap.height, maxDim);
      }
    } catch {
      // Fall back to standard Image element if browser rejects resize options or codec
    } finally {
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // ignore
        }
      }
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const el = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      el.onload = () => resolve();
      el.onerror = () =>
        reject(new Error('Could not load that image. Please choose a JPG, PNG, or WebP photo.'));
      el.src = objectUrl;
    });
    return drawImageToSizedCanvas(el, el.naturalWidth, el.naturalHeight, maxDim);
  } finally {
    el.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Loads a compressed JPEG data URL back into a bounded canvas on demand
 * (used when the user taps "Adjust scan" after we freed the raw canvas on mobile).
 */
export async function loadDataUrlToCanvas(
  dataUrl: string,
  maxDim = getRecommendedScanMaxDim()
): Promise<HTMLCanvasElement> {
  const el = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      el.onload = () => resolve();
      el.onerror = () => reject(new Error('Could not reopen letter preview for editing.'));
      el.src = dataUrl;
    });
    return drawImageToSizedCanvas(el, el.naturalWidth, el.naturalHeight, maxDim);
  } finally {
    el.src = '';
  }
}

export async function compressImageFileToJpeg(file: Blob): Promise<{
  imageDataUrl: string;
  pageCount: number;
}> {
  const canvas = await loadImageFileToCanvas(file, getRecommendedScanMaxDim());
  try {
    const imageDataUrl = await canvasToCompressedJpegAsync(canvas);
    return { imageDataUrl, pageCount: 1 };
  } finally {
    releaseCanvas(canvas);
  }
}

export function captureVideoFrameToCanvas(
  video: HTMLVideoElement,
  maxDim = getRecommendedScanMaxDim()
): HTMLCanvasElement {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    throw new Error('Camera is still focusing. Please wait a moment and tap capture again.');
  }
  return drawImageToSizedCanvas(video, vw, vh, maxDim);
}

let pdfWorkerConfigured = false;

export async function extractPdfTextLayer(
  file: File,
  maxPages: number = LIMITS.LETTER_STORED_PAGES_MAX
): Promise<{ text: string; pageCount: number; hasDigitalText: boolean }> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfWorkerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    pdfWorkerConfigured = true;
  }

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  try {
    const pageCount = Math.max(1, Math.min(LIMITS.LETTER_PAGE_COUNT_MAX, pdf.numPages || 1));
    const pagesToRead = Math.min(pageCount, Math.max(1, maxPages));
    const pageTexts: string[] = [];

    for (let p = 1; p <= pagesToRead; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine: string[] = [];
      let lastY: number | null = null;

      for (const item of content.items as Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>) {
        const str = typeof item.str === 'string' ? item.str : '';
        const y = Array.isArray(item.transform) && item.transform.length >= 6 ? item.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.length > 0) {
          lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
          currentLine = [];
        }
        if (str.trim()) currentLine.push(str.trim());
        if (item.hasEOL && currentLine.length > 0) {
          lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
          currentLine = [];
        }
        if (y !== null) lastY = y;
      }
      if (currentLine.length > 0) {
        lines.push(currentLine.join(' ').replace(/\s+/g, ' ').trim());
      }
      const pageBody = lines.filter(Boolean).join('\n');
      if (pageBody) {
        pageTexts.push(`[Page ${p}]\n${pageBody}`);
      }
    }

    const joined = pageTexts.filter(Boolean).join('\n\n').trim();
    const alphaWords = joined.match(/[A-Za-z]{3,}/g) || [];
    const hasDigitalText = joined.length >= 60 && alphaWords.length >= 8;
    return { text: joined, pageCount, hasDigitalText };
  } finally {
    await loadingTask.destroy();
  }
}

export async function renderPdfPagesToJpegs(
  file: File,
  maxPages: number = LIMITS.LETTER_STORED_PAGES_MAX,
  onPageProgress?: (rendered: number, totalToRender: number) => void
): Promise<{
  pageDataUrls: string[];
  pageCount: number;
}> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfWorkerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    pdfWorkerConfigured = true;
  }

  const maxDim = getRecommendedScanMaxDim();
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const canvas = document.createElement('canvas');
  try {
    const pageCount = Math.max(1, Math.min(LIMITS.LETTER_PAGE_COUNT_MAX, pdf.numPages || 1));
    const pagesToRender = Math.min(pageCount, Math.max(1, maxPages));
    const pageDataUrls: string[] = [];

    for (let p = 1; p <= pagesToRender; p++) {
      onPageProgress?.(p, pagesToRender);
      const page = await pdf.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const targetScale = Math.min(1.6, maxDim / Math.max(baseViewport.width, baseViewport.height, 1));
      const viewport = page.getViewport({ scale: Math.max(0.75, targetScale) });

      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Browser canvas is unavailable.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      }).promise;

      const imageDataUrl = await canvasToCompressedJpegAsync(canvas);
      pageDataUrls.push(imageDataUrl);
      if (p < pagesToRender) {
        await yieldToBrowser();
      }
    }

    return { pageDataUrls, pageCount };
  } finally {
    releaseCanvas(canvas);
    await loadingTask.destroy();
  }
}

export async function renderPdfFirstPageToJpeg(file: File): Promise<{
  imageDataUrl: string;
  pageCount: number;
}> {
  const { pageDataUrls, pageCount } = await renderPdfPagesToJpegs(file, 1);
  return { imageDataUrl: pageDataUrls[0] || '', pageCount };
}

export function buildSearchableLetterText(
  pageTexts: string[],
  startPageNumber = 1
): string {
  const blocks: string[] = [];
  for (let i = 0; i < pageTexts.length; i++) {
    const clean = (pageTexts[i] || '').replace(/\r\n/g, '\n').trim();
    if (!clean) continue;
    const pageNum = startPageNumber + i;
    if (/^\[Page\s+\d+\]/i.test(clean)) {
      blocks.push(clean);
    } else {
      blocks.push(`[Page ${pageNum}]\n${clean}`);
    }
  }
  return blocks.join('\n\n').slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX);
}

export function downloadJpegDataUrl(dataUrl: string, fileName: string): void {
  if (!isSafeJpegDataUrl(dataUrl)) return;
  const cleanName = (fileName || 'appointment-letter')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_\-]+/g, '-')
    .slice(0, 60);
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${cleanName || 'appointment-letter'}.jpg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const LETTER_CATEGORY_LABELS: Record<LetterCategory, string> = {
  appointment: 'Appointment',
  clinical: 'Clinic letter',
  result: 'Test / scan result',
  referral: 'Referral',
  discharge: 'Discharge summary',
  other: 'Other record',
};

const VALID_LETTER_CATEGORIES = new Set<LetterCategory>([
  'appointment',
  'clinical',
  'result',
  'referral',
  'discharge',
  'other',
]);

export function normalizeLetterCategory(
  raw: unknown,
  fallback: LetterCategory = 'appointment'
): LetterCategory {
  if (typeof raw === 'string' && VALID_LETTER_CATEGORIES.has(raw as LetterCategory)) {
    return raw as LetterCategory;
  }
  return fallback;
}

export function inferLetterCategory(
  letter: Pick<AppointmentLetter, 'letterCategory' | 'eventId' | 'appointmentDate'>
): LetterCategory {
  if (letter.letterCategory && VALID_LETTER_CATEGORIES.has(letter.letterCategory)) {
    return letter.letterCategory;
  }
  if (letter.eventId || letter.appointmentDate) {
    return 'appointment';
  }
  return 'other';
}

export interface LetterSearchMatch {
  matched: boolean;
  snippet: string;
  pageNumber: number | null;
}

export function findLetterSearchMatch(
  letter: AppointmentLetter,
  rawQuery: string
): LetterSearchMatch {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { matched: true, snippet: '', pageNumber: null };

  const tokens = q.split(/\s+/).filter(Boolean);
  const category = inferLetterCategory(letter);
  const metaHaystack = [
    letter.title,
    letter.hospital,
    letter.department,
    letter.patientName,
    letter.referenceNumber,
    letter.contactPhone,
    letter.extractedSummary,
    LETTER_CATEGORY_LABELS[category],
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();

  const searchable = letter.searchableText || '';
  const fullHaystack = `${metaHaystack}\n${searchable.toLowerCase()}`;
  const allMatch = tokens.every((tok) => fullHaystack.includes(tok));
  if (!allMatch) {
    return { matched: false, snippet: '', pageNumber: null };
  }

  // Prefer finding the snippet inside the full-text body (with page marker), else summary
  const sourceText = searchable || letter.extractedSummary || '';
  if (!sourceText) {
    return { matched: true, snippet: '', pageNumber: null };
  }

  const lowerSource = sourceText.toLowerCase();
  let hitIdx = lowerSource.indexOf(q);
  let hitLen = q.length;
  if (hitIdx < 0) {
    for (const tok of tokens) {
      const idx = lowerSource.indexOf(tok);
      if (idx >= 0) {
        hitIdx = idx;
        hitLen = tok.length;
        break;
      }
    }
  }

  if (hitIdx < 0) {
    return { matched: true, snippet: '', pageNumber: null };
  }

  let pageNumber: number | null = null;
  if (searchable && sourceText === searchable) {
    const beforeHit = sourceText.slice(0, hitIdx);
    const pageMarkers = Array.from(beforeHit.matchAll(/\[Page\s+(\d+)\]/gi));
    if (pageMarkers.length > 0) {
      const parsed = Number(pageMarkers[pageMarkers.length - 1][1]);
      if (Number.isInteger(parsed) && parsed >= 1) {
        pageNumber = parsed;
      }
    }
  }

  const start = Math.max(0, hitIdx - 38);
  const end = Math.min(sourceText.length, hitIdx + hitLen + 62);
  let rawSnippet = sourceText
    .slice(start, end)
    .replace(/\[Page\s+\d+\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (start > 0 && rawSnippet) rawSnippet = `…${rawSnippet}`;
  if (end < sourceText.length && rawSnippet) rawSnippet = `${rawSnippet}…`;

  return { matched: true, snippet: rawSnippet, pageNumber };
}

/**
 * Canonical date used to order hospital letters chronologically:
 * prefers the printed date of the letter (`letterDate`), falling back
 * to `appointmentDate` for legacy appointment-letter scans.
 */
export function getEffectiveLetterDate(
  letter: Pick<AppointmentLetter, 'letterDate' | 'appointmentDate'>
): string {
  const ld = typeof letter.letterDate === 'string' ? letter.letterDate.trim() : '';
  if (PATTERNS.DATE.test(ld)) return ld;
  const ad = typeof letter.appointmentDate === 'string' ? letter.appointmentDate.trim() : '';
  if (PATTERNS.DATE.test(ad)) return ad;
  return '';
}

export function sortLettersByDate(
  list: AppointmentLetter[],
  order: 'desc' | 'asc' = 'desc'
): AppointmentLetter[] {
  return [...list].sort((a, b) => {
    const aDate = getEffectiveLetterDate(a);
    const bDate = getEffectiveLetterDate(b);
    if (aDate && bDate && aDate !== bDate) {
      return order === 'desc' ? bDate.localeCompare(aDate) : aDate.localeCompare(bDate);
    }
    if (aDate && !bDate) return -1;
    if (!aDate && bDate) return 1;

    const aAppt = PATTERNS.DATE.test(a.appointmentDate || '') ? a.appointmentDate : '';
    const bAppt = PATTERNS.DATE.test(b.appointmentDate || '') ? b.appointmentDate : '';
    if (aAppt && bAppt && aAppt !== bAppt) {
      return order === 'desc' ? bAppt.localeCompare(aAppt) : aAppt.localeCompare(bAppt);
    }

    const titleCmp = a.title.localeCompare(b.title);
    if (titleCmp !== 0) return titleCmp;
    return a.id.localeCompare(b.id);
  });
}
