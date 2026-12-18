import { createWorker, PSM, type Block, type Worker, type Word } from 'tesseract.js';
import {
  LIMITS,
  PATTERNS,
  type OCRScanResult,
  type TimetableDayNumber,
  type TimetableLessonKind,
  type TimetableMatchedDate,
  type TimetableRotation,
  type TimetableScannedLesson,
  type TimetableScanResult,
  type TimetableWeekCode,
  type TimetableWeekStyle,
  type WorkRotaScanEntry,
  type WorkRotaScanResult,
  type WorkShiftCode,
} from '../types';
import { getTodayISO, makeSafeId } from './dateUtils';
import {
  extractPdfTextLayer,
  loadDataUrlToCanvas,
  loadImageFileToCanvas,
  releaseCanvas,
  resolveLetterMimeType,
} from './letterUtils';
import {
  deduplicateTimetableLessons,
  extractMonthYearHint,
  formatIngredientsText,
  getWeekdayNumber,
  isNamedVenueText,
  normalizeImportedRoom,
  normalizeTimetableTime,
  parseIngredientsLines,
  parsePastedTimetableText,
  parsePrintedCalendarDateToISO,
  sanitizeTimetableLesson,
  splitRoomAndTeacher,
} from './timetableUtils';

export interface OfflineOcrProgress {
  status: string;
  progress: number; // 0..1
}

let sharedWorkerPromise: Promise<Worker> | null = null;
let workerQueue: Promise<unknown> = Promise.resolve();
let activeProgressCallback: ((info: OfflineOcrProgress) => void) | null = null;

function normalizeOfflineOcrInitError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  if (lower.includes('quota') || lower.includes('storage') || lower.includes('disk full')) {
    return new Error(
      'Device storage is full — free up a little space so offline English OCR can be saved.'
    );
  }
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (
    isOffline ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('traineddata')
  ) {
    return new Error(
      'Offline OCR needs a one-time internet connection to download English reading data. You can still save this letter and type the details manually.'
    );
  }
  return err instanceof Error ? err : new Error(raw || 'Could not start offline text reader.');
}

async function getSharedWorker(): Promise<Worker> {
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = createWorker('eng', 1, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr/tesseract-core-lstm.wasm.js',
      cacheMethod: 'write',
      logger: (msg) => {
        if (activeProgressCallback && typeof msg.progress === 'number') {
          activeProgressCallback({
            status: msg.status || 'Reading text offline',
            progress: Math.max(0, Math.min(1, msg.progress)),
          });
        }
      },
    }).catch((err) => {
      sharedWorkerPromise = null;
      throw normalizeOfflineOcrInitError(err);
    });
  }
  return sharedWorkerPromise;
}

async function resetSharedWorker(): Promise<void> {
  const existing = sharedWorkerPromise;
  sharedWorkerPromise = null;
  if (existing) {
    try {
      const worker = await existing;
      await worker.terminate();
    } catch {
      // ignore termination failure
    }
  }
}

interface ExtractedWord {
  text: string;
  confidence: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  h: number;
}

function extractWordsFromBlocks(blocks: Block[] | null | undefined): ExtractedWord[] {
  const out: ExtractedWord[] = [];
  if (!Array.isArray(blocks)) return out;
  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const word of (line.words || []) as Word[]) {
          const text = (word.text || '').trim();
          if (!text) continue;
          const x0 = word.bbox?.x0 ?? 0;
          const y0 = word.bbox?.y0 ?? 0;
          const x1 = word.bbox?.x1 ?? x0;
          const y1 = word.bbox?.y1 ?? y0;
          out.push({
            text,
            confidence: typeof word.confidence === 'number' ? word.confidence : 0,
            x0,
            y0,
            x1,
            y1,
            cx: (x0 + x1) / 2,
            cy: (y0 + y1) / 2,
            h: Math.max(1, y1 - y0),
          });
        }
      }
    }
  }
  return out;
}

function groupWordsIntoLines(words: ExtractedWord[]): Array<{ y: number; text: string; words: ExtractedWord[] }> {
  if (words.length === 0) return [];
  const heights = words.map((w) => w.h).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 16;
  const yTolerance = Math.max(8, medianH * 0.62);

  const sorted = [...words].sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
  const lines: Array<{ y: number; words: ExtractedWord[] }> = [];

  for (const word of sorted) {
    let targetLine: { y: number; words: ExtractedWord[] } | null = null;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (Math.abs(lines[i].y - word.cy) <= yTolerance) {
        targetLine = lines[i];
        break;
      }
      if (word.cy - lines[i].y > yTolerance * 2) break;
    }
    if (!targetLine) {
      lines.push({ y: word.cy, words: [word] });
    } else {
      targetLine.words.push(word);
      const sum = targetLine.words.reduce((acc, w) => acc + w.cy, 0);
      targetLine.y = sum / targetLine.words.length;
    }
  }

  return lines.map((ln) => {
    const ordered = [...ln.words].sort((a, b) => a.x0 - b.x0);
    return {
      y: ln.y,
      words: ordered,
      text: ordered.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim(),
    };
  });
}

async function createScaledCanvasForOcr(
  source: File | Blob | HTMLCanvasElement | string,
  opts?: { minLongEdge?: number; maxLongEdge?: number }
): Promise<HTMLCanvasElement> {
  const minLong = opts?.minLongEdge ?? 1500;
  const maxLong = opts?.maxLongEdge ?? 2400;

  let baseCanvas: HTMLCanvasElement;
  let ownsBase = false;

  if (source instanceof HTMLCanvasElement) {
    baseCanvas = source;
  } else if (typeof source === 'string') {
    baseCanvas = await loadDataUrlToCanvas(source, maxLong);
    ownsBase = true;
  } else {
    baseCanvas = await loadImageFileToCanvas(source, maxLong);
    ownsBase = true;
  }

  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const longEdge = Math.max(w, h);

  if (longEdge >= minLong && longEdge <= maxLong && !ownsBase) {
    const clone = document.createElement('canvas');
    clone.width = w;
    clone.height = h;
    const ctx = clone.getContext('2d');
    if (ctx) ctx.drawImage(baseCanvas, 0, 0);
    return clone;
  }

  if (longEdge >= minLong && longEdge <= maxLong && ownsBase) {
    return baseCanvas;
  }

  const scale =
    longEdge < minLong
      ? Math.min(2.2, minLong / Math.max(1, longEdge))
      : maxLong / Math.max(1, longEdge);
  const outW = Math.max(1, Math.round(w * scale));
  const outH = Math.max(1, Math.round(h * scale));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) {
    if (ownsBase) releaseCanvas(baseCanvas);
    return out;
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(baseCanvas, 0, 0, outW, outH);
  if (ownsBase) releaseCanvas(baseCanvas);
  return out;
}

/**
 * Produces a high-contrast grayscale canvas for OCR and automatically inverts
 * dark-mode screenshots (bright text on dark slate/navy background).
 */
function buildContrastOcrCanvas(colorCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = colorCanvas.width;
  out.height = colorCanvas.height;
  const srcCtx = colorCanvas.getContext('2d');
  const dstCtx = out.getContext('2d');
  if (!srcCtx || !dstCtx) return out;

  const imgData = srcCtx.getImageData(0, 0, colorCanvas.width, colorCanvas.height);
  const data = imgData.data;
  const totalPixels = colorCanvas.width * colorCanvas.height;
  const step = Math.max(1, Math.floor(totalPixels / 12000));

  let lumSum = 0;
  let sampleCount = 0;
  for (let i = 0; i < totalPixels; i += step) {
    const idx = i * 4;
    lumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    sampleCount++;
  }
  const avgLum = sampleCount > 0 ? lumSum / sampleCount : 220;
  const invert = avgLum < 112;

  for (let i = 0; i < data.length; i += 4) {
    let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (invert) lum = 255 - lum;
    // Gentle contrast stretch without aggressive binarization so thin digits survive
    const stretched = Math.max(0, Math.min(255, Math.round((lum - 18) * 1.16)));
    data[i] = stretched;
    data[i + 1] = stretched;
    data[i + 2] = stretched;
    data[i + 3] = 255;
  }

  dstCtx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Specialized contrast canvas for school timetables:
 * - Inverts global dark-mode screenshots automatically.
 * - Uses a fast O(W*H) integral-image 29x29 local background mean to flip white/light
 *   text inside coloured pills (e.g. "MAIN STAFF ROOM", "SPORTS / FIELD", "ROOM 94")
 *   and dark teal day/week banners into crisp black-on-white for Tesseract.
 */
function buildTimetableOcrCanvas(colorCanvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = colorCanvas.width;
  const h = colorCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const srcCtx = colorCanvas.getContext('2d');
  const dstCtx = out.getContext('2d');
  if (!srcCtx || !dstCtx || w <= 0 || h <= 0) return out;

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const totalPixels = w * h;

  const step = Math.max(1, Math.floor(totalPixels / 12000));
  let lumSum = 0;
  let sampleCount = 0;
  for (let i = 0; i < totalPixels; i += step) {
    const idx = i * 4;
    lumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    sampleCount++;
  }
  const avgLum = sampleCount > 0 ? lumSum / sampleCount : 220;
  const globalInvert = avgLum < 112;

  const lum = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    let v = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    if (globalInvert) v = 255 - v;
    lum[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }

  // Blank out dark vertical left icon navigation rails (e.g. SIMS Parent sidebar)
  // so sidebar icons never turn into stray OCR noise beside lessons.
  let maskLeftRailEndX = -1;
  if (!globalInvert && w >= 240 && h >= 240) {
    const maxProbeX = Math.floor(w * 0.22);
    const minBandW = Math.max(24, Math.floor(w * 0.04));
    const maxStartX = Math.floor(w * 0.03);
    const yStep = Math.max(1, Math.floor(h / 400));
    const colDarkRatio = new Float32Array(maxProbeX + 1);
    for (let x = 0; x <= maxProbeX; x++) {
      let darkCount = 0;
      let totalSampled = 0;
      for (let y = 0; y < h; y += yStep) {
        if (lum[y * w + x] < 68) darkCount++;
        totalSampled++;
      }
      colDarkRatio[x] = totalSampled > 0 ? darkCount / totalSampled : 0;
    }

    let runStart = -1;
    for (let x = 0; x <= maxStartX; x++) {
      if (colDarkRatio[x] >= 0.48) {
        runStart = x;
        break;
      }
    }
    if (runStart >= 0) {
      let runEnd = runStart;
      while (runEnd + 1 <= maxProbeX && colDarkRatio[runEnd + 1] >= 0.45) {
        runEnd++;
      }
      const bandWidth = runEnd - runStart + 1;
      const afterRailX = Math.min(maxProbeX, runEnd + 6);
      if (bandWidth >= minBandW && colDarkRatio[afterRailX] < 0.32) {
        maskLeftRailEndX = runEnd + 2;
      }
    }
  }

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const idx = (rowOff + x) * 4;
      if (x <= maskLeftRailEndX) {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 255;
        continue;
      }
      const stretched = Math.max(0, Math.min(255, Math.round((lum[rowOff + x] - 18) * 1.16)));
      data[idx] = stretched;
      data[idx + 1] = stretched;
      data[idx + 2] = stretched;
      data[idx + 3] = 255;
    }
  }

  dstCtx.putImageData(imgData, 0, 0);
  return out;
}

async function runOcrOnCanvas(
  canvas: HTMLCanvasElement,
  psm: PSM,
  onProgress?: (info: OfflineOcrProgress) => void
): Promise<{ text: string; words: ExtractedWord[] }> {
  const task = workerQueue.then(async () => {
    activeProgressCallback = onProgress || null;
    try {
      const worker = await getSharedWorker();
      await worker.setParameters({
        tessedit_pageseg_mode: psm,
        preserve_interword_spaces: '1',
      });
      const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const text = (result.data.text || '').trim();
      const words = extractWordsFromBlocks(result.data.blocks);
      return { text, words };
    } catch (err) {
      await resetSharedWorker();
      throw err;
    } finally {
      activeProgressCallback = null;
    }
  });

  workerQueue = task.catch(() => undefined);
  return task;
}

const MONTH_NAMES: Array<{ name: RegExp; month: number; label: string }> = [
  { name: /\bjan(?:uary)?\b/i, month: 1, label: 'January' },
  { name: /\bfeb(?:ruary)?\b/i, month: 2, label: 'February' },
  { name: /\bmar(?:ch)?\b/i, month: 3, label: 'March' },
  { name: /\bapr(?:il)?\b/i, month: 4, label: 'April' },
  { name: /\bmay\b/i, month: 5, label: 'May' },
  { name: /\bjune?\b/i, month: 6, label: 'June' },
  { name: /\bjuly?\b/i, month: 7, label: 'July' },
  { name: /\baug(?:ust)?\b/i, month: 8, label: 'August' },
  { name: /\bsep(?:t(?:ember)?)?\b/i, month: 9, label: 'September' },
  { name: /\boct(?:ober)?\b/i, month: 10, label: 'October' },
  { name: /\bnov(?:ember)?\b/i, month: 11, label: 'November' },
  { name: /\bdec(?:ember)?\b/i, month: 12, label: 'December' },
];

function formatISODate(year: number, month1To12: number, day1To31: number): string {
  const d = new Date(year, month1To12 - 1, day1To31);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month1To12 - 1 ||
    d.getDate() !== day1To31
  ) {
    return '';
  }
  return `${year}-${String(month1To12).padStart(2, '0')}-${String(day1To31).padStart(2, '0')}`;
}

function repairOcrTimeToken(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[OoCc(\[]/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Zz]/g, '2')
    .replace(/\./g, ':');
  const match = /^([0-9]{1,2}):([0-9]{2})$/.exec(cleaned);
  if (!match) return '';
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function detectRotaHeaderWeekdayColumns(
  words: ExtractedWord[],
  canvasWidth: number
): { boundaries: number[]; sundayFirst: boolean } {
  const lines = groupWordsIntoLines(words);
  for (const ln of lines.slice(0, 12)) {
    const tokens = ln.words.filter((w) =>
      /^(s|m|t|w|f|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)$/i.test(w.text)
    );
    if (tokens.length >= 6 && tokens.length <= 7) {
      const sorted = [...tokens].sort((a, b) => a.cx - b.cx);
      const letters = sorted.map((w) => w.text[0].toUpperCase());
      const sundayFirst = letters[0] === 'S' && letters[letters.length - 1] === 'S';
      if (sorted.length === 7) {
        const boundaries: number[] = [0];
        for (let i = 0; i < 6; i++) {
          boundaries.push((sorted[i].cx + sorted[i + 1].cx) / 2);
        }
        boundaries.push(canvasWidth);
        return { boundaries, sundayFirst };
      }
    }
  }

  // Fallback: 7 equal bands spanning the active grid width
  const boundaries: number[] = [];
  const step = canvasWidth / 7;
  for (let i = 0; i <= 7; i++) boundaries.push(i * step);
  return { boundaries, sundayFirst: true };
}

function checkCellStarOrBadgePixel(
  colorCtx: CanvasRenderingContext2D | null,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): boolean {
  if (!colorCtx) return false;
  const rx = Math.max(0, Math.floor(x0));
  const ry = Math.max(0, Math.floor(y0));
  const rw = Math.max(1, Math.min(colorCtx.canvas.width - rx, Math.ceil(x1 - rx)));
  const rh = Math.max(1, Math.min(colorCtx.canvas.height - ry, Math.ceil(y1 - ry)));
  if (rw <= 2 || rh <= 2) return false;

  try {
    const data = colorCtx.getImageData(rx, ry, rw, rh).data;
    let yellowStarPixels = 0;
    let greenBadgePixels = 0;

    for (let py = 0; py < rh; py++) {
      for (let px = 0; px < rw; px++) {
        const idx = (py * rw + px) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        // Amber/gold star cluster
        if (r > 190 && g > 135 && g < 235 && b < 110 && r - b > 95) {
          yellowStarPixels++;
        }
        // Top-right corner green indicator badge
        if (px >= rw * 0.68 && py <= rh * 0.35 && g > 135 && g - r > 22 && g - b > 22) {
          greenBadgePixels++;
        }
      }
    }
    return yellowStarPixels >= 8 || greenBadgePixels >= 10;
  } catch {
    return false;
  }
}

export async function scanWorkRotaOffline(
  file: File,
  onProgress?: (info: OfflineOcrProgress) => void
): Promise<WorkRotaScanResult> {
  const colorCanvas = await createScaledCanvasForOcr(file, { minLongEdge: 1650, maxLongEdge: 2400 });
  const ocrCanvas = buildContrastOcrCanvas(colorCanvas);

  try {
    const { text, words } = await runOcrOnCanvas(ocrCanvas, PSM.SPARSE_TEXT, onProgress);

    // 1. Month + Year
    const now = new Date();
    let baseMonth = now.getMonth() + 1;
    let baseYear = now.getFullYear();
    let monthLabel = '';

    for (const m of MONTH_NAMES) {
      const mMatch = new RegExp(`${m.name.source}\\s*(20[2-3][0-9])?`, 'i').exec(text);
      if (mMatch) {
        baseMonth = m.month;
        if (mMatch[1]) baseYear = Number(mMatch[1]);
        monthLabel = `${m.label} ${baseYear}`;
        break;
      }
    }
    if (!monthLabel) {
      const yrMatch = /\b(20[2-3][0-9])\b/.exec(text);
      if (yrMatch) baseYear = Number(yrMatch[1]);
      monthLabel = `${MONTH_NAMES[baseMonth - 1]?.label || 'Work'} ${baseYear}`;
    }

    // 2. Last updated stamp
    let lastUpdatedStamp = '';
    const stampMatch =
      /(?:last\s*updated|updated)\s*[:\-]?\s*([0-3]?[0-9][\/\-][0-1]?[0-9][\/\-]20[2-3][0-9](?:\s*(?:at\s*)?[0-2]?[0-9]:[0-5][0-9])?)/i.exec(
        text
      );
    if (stampMatch) {
      lastUpdatedStamp = stampMatch[1].replace(/\s+/g, ' ').trim().slice(0, LIMITS.WORK_ROTA_STAMP_MAX);
    }

    // 3. Column bands + day number anchors
    const { boundaries } = detectRotaHeaderWeekdayColumns(words, colorCanvas.width);
    const colOfX = (cx: number): number => {
      for (let c = 0; c < 7; c++) {
        if (cx >= boundaries[c] && cx <= boundaries[c + 1]) return c;
      }
      return Math.max(0, Math.min(6, Math.floor((cx / Math.max(1, colorCanvas.width)) * 7)));
    };

    const gridTopCutoff = colorCanvas.height * 0.14;
    const dayCandidates = words
      .filter((w) => {
        if (w.cy < gridTopCutoff) return false;
        const cleaned = w.text.replace(/[^0-9]/g, '');
        if (!/^[0-9]{1,2}$/.test(cleaned) || w.text.length > 3) return false;
        const num = Number(cleaned);
        return num >= 1 && num <= 31;
      })
      .map((w) => ({
        day: Number(w.text.replace(/[^0-9]/g, '')),
        col: colOfX(w.cx),
        word: w,
      }));

    // Cluster day candidates into horizontal week rows
    const rowBuckets: Array<{ y: number; items: typeof dayCandidates }> = [];
    for (const cand of [...dayCandidates].sort((a, b) => a.word.cy - b.word.cy)) {
      let bucket = rowBuckets.find((b) => Math.abs(b.y - cand.word.cy) <= colorCanvas.height * 0.055);
      if (!bucket) {
        bucket = { y: cand.word.cy, items: [cand] };
        rowBuckets.push(bucket);
      } else {
        bucket.items.push(cand);
        bucket.y = bucket.items.reduce((s, it) => s + it.word.cy, 0) / bucket.items.length;
      }
    }

    // Keep week rows with at least 2 day numbers
    const validRows = rowBuckets.filter((r) => r.items.length >= 2);
    const rowHeightEst =
      validRows.length >= 2
        ? (validRows[validRows.length - 1].y - validRows[0].y) / (validRows.length - 1)
        : colorCanvas.height * 0.13;

    // Resolve each cell's YYYY-MM-DD handling leading prev-month & trailing next-month rollover
    const prevMonth = baseMonth === 1 ? 12 : baseMonth - 1;
    const prevYear = baseMonth === 1 ? baseYear - 1 : baseYear;
    const nextMonth = baseMonth === 12 ? 1 : baseMonth + 1;
    const nextYear = baseMonth === 12 ? baseYear + 1 : baseYear;

    const firstRowOneIdx = validRows.findIndex((r) => r.items.some((it) => it.day === 1));
    const colorCtx = colorCanvas.getContext('2d');
    const entries: WorkRotaScanEntry[] = [];
    const seenDates = new Set<string>();

    for (let rIdx = 0; rIdx < validRows.length; rIdx++) {
      const row = validRows[rIdx];
      // Deduplicate column inside same row by picking top-most small number
      const byCol = new Map<number, (typeof dayCandidates)[number]>();
      for (const it of row.items) {
        const existing = byCol.get(it.col);
        if (!existing || it.word.cy < existing.word.cy) {
          byCol.set(it.col, it);
        }
      }

      const cellTop = Math.max(0, row.y - rowHeightEst * 0.22);
      const cellBottom =
        rIdx + 1 < validRows.length
          ? Math.min(colorCanvas.height, validRows[rIdx + 1].y - rowHeightEst * 0.16)
          : Math.min(colorCanvas.height, row.y + rowHeightEst * 0.85);

      for (const [col, anchor] of byCol.entries()) {
        let resolvedYear = baseYear;
        let resolvedMonth = baseMonth;

        if ((firstRowOneIdx === -1 && rIdx === 0 && anchor.day >= 20) || (rIdx <= firstRowOneIdx && anchor.day >= 20)) {
          resolvedYear = prevYear;
          resolvedMonth = prevMonth;
        } else if (rIdx >= Math.max(3, validRows.length - 2) && anchor.day <= 14) {
          resolvedYear = nextYear;
          resolvedMonth = nextMonth;
        }

        const dateISO = formatISODate(resolvedYear, resolvedMonth, anchor.day);
        if (!dateISO || seenDates.has(dateISO)) continue;

        const colLeft = boundaries[col];
        const colRight = boundaries[col + 1];
        const cellWords = words
          .filter(
            (w) =>
              w !== anchor.word &&
              w.cx >= colLeft - 4 &&
              w.cx <= colRight + 4 &&
              w.cy >= cellTop &&
              w.cy <= cellBottom
          )
          .sort((a, b) => a.cy - b.cy || a.x0 - b.x0);

        if (cellWords.length === 0) continue;

        const cellTokens = cellWords.map((w) => w.text.trim());
        const joinedCell = cellTokens.join(' ');
        const upperJoined = joinedCell.toUpperCase();

        const foundCodes: Array<{ code: WorkShiftCode; rawLabel: string }> = [];

        // Check active shift codes + DO
        if (/\b(?:DAY\s*OFF|D\/O|DO)\b/.test(upperJoined)) {
          foundCodes.push({ code: 'DO', rawLabel: 'DO' });
        }
        const halfLdMatch = /\b((?:1\/2|HALF)\s*LD|LD\s*(?:1\/2|HALF))\b/i.exec(joinedCell);
        if (halfLdMatch) {
          foundCodes.push({ code: 'LD', rawLabel: halfLdMatch[1].replace(/\s+/g, ' ').toUpperCase() });
        } else if (/\b(LD|LONG\s*DAY)\b/.test(upperJoined)) {
          foundCodes.push({ code: 'LD', rawLabel: 'LD' });
        }
        if (/\b(TW|TWILIGHT)\b/.test(upperJoined)) {
          foundCodes.push({ code: 'TW', rawLabel: 'TW' });
        }
        if (/\b(NIGHT|N)\b/.test(upperJoined)) {
          foundCodes.push({ code: 'N', rawLabel: 'N' });
        }
        if (/\bD\b/.test(upperJoined) && !/\bDO\b/.test(upperJoined)) {
          foundCodes.push({ code: 'D', rawLabel: 'D' });
        }

        if (foundCodes.length === 0) continue;

        let chosen = foundCodes[foundCodes.length - 1];
        let supersededCode: WorkShiftCode | '' = '';
        let supersededRawLabel = '';

        const nonDo = foundCodes.filter((c) => c.code !== 'DO');
        if (nonDo.length > 0 && foundCodes.some((c) => c.code === 'DO')) {
          chosen = nonDo[nonDo.length - 1];
          supersededCode = 'DO';
          supersededRawLabel = 'DO';
        } else if (foundCodes.length > 1) {
          supersededCode = foundCodes[0].code;
          supersededRawLabel = foundCodes[0].rawLabel;
          chosen = foundCodes[foundCodes.length - 1];
        }

        // Extract printed start time in cell (repaired against clipped brackets/chars)
        let printedStartTime = '';
        for (const tok of cellTokens) {
          const timeCandidate = repairOcrTimeToken(tok);
          if (timeCandidate) {
            printedStartTime = timeCandidate;
            break;
          }
        }

        const hasStarChar = /[★*☆]/.test(joinedCell);
        const hasStarPixels = checkCellStarOrBadgePixel(colorCtx, colLeft, cellTop, colRight, cellBottom);
        const starred = hasStarChar || hasStarPixels || Boolean(supersededCode);

        seenDates.add(dateISO);
        entries.push({
          date: dateISO,
          code: chosen.code,
          rawLabel: chosen.rawLabel,
          startTime: printedStartTime,
          starred,
          supersededCode,
          supersededRawLabel,
        });
      }
    }

    entries.sort((a, b) => a.date.localeCompare(b.date));

    const confidenceNote =
      entries.length > 0
        ? `Read ${entries.length} ${entries.length === 1 ? 'shift' : 'shifts'} offline in your browser (0 AI quota used). Review codes, times, and ★ highlights below.`
        : 'Offline reader could not spot shift codes in that screenshot. You can try the manual AI fallback button or add shifts directly in Work.';

    return {
      lastUpdatedStamp,
      monthLabel,
      confidenceNote,
      entries,
    };
  } finally {
    releaseCanvas(colorCanvas);
    releaseCanvas(ocrCanvas);
  }
}

function inferTimetableKindFromText(subject: string, period: string): TimetableLessonKind {
  const combined = `${period} ${subject}`.toLowerCase();
  if (/\b(break|recess|lunch)\b/.test(combined)) return 'break';
  if (/\b(reg|registration|tutor|form\s*time|assembly)\b/.test(combined)) return 'registration';
  if (/\b(club|choir|orchestra|homework\s*club|robotics|chess)\b/.test(combined)) return 'club';
  return 'lesson';
}

interface RowTimeBand {
  yCenter: number;
  yTop: number;
  yBottom: number;
  startTime: string;
  endTime: string;
}

const GRID_DAY_PATTERNS: Array<{ day: TimetableDayNumber; regex: RegExp }> = [
  { day: 1, regex: /^(?:[mr]?on(?:da[yv])?|rnonda[yv])$/i },
  { day: 2, regex: /^(?:[tl1]ue(?:s(?:da[yv])?)?)$/i },
  { day: 3, regex: /^(?:wed(?:nesda[yv]|nesdy)?)$/i },
  { day: 4, regex: /^(?:[tf]hu(?:r(?:s(?:da[yv])?)?)?)$/i },
  { day: 5, regex: /^(?:fri(?:da[yv])?|fn[id]a[yv])$/i },
];

function extractRowTimeBands(words: ExtractedWord[], minY: number, maxX: number): RowTimeBand[] {
  const marginWords = words.filter(
    (w) => w.cy > minY && w.cx < maxX && /[0-2]?[0-9][:.][0-5][0-9]/.test(w.text)
  );
  if (marginWords.length === 0) return [];

  const timeLines = groupWordsIntoLines(marginWords)
    .map((ln) => {
      const times = Array.from(ln.text.matchAll(/\b([0-2]?[0-9][:.][0-5][0-9])\b/g))
        .map((m) => normalizeTimetableTime(m[1]))
        .filter(Boolean);
      return { y: ln.y, times };
    })
    .filter((ln) => ln.times.length > 0)
    .sort((a, b) => a.y - b.y);

  if (timeLines.length === 0) return [];

  // Pair stacked "08:55" above "09:55" into a single row band
  const rawBands: Array<{ yCenter: number; startTime: string; endTime: string }> = [];
  for (let i = 0; i < timeLines.length; i++) {
    const cur = timeLines[i];
    if (cur.times.length >= 2) {
      rawBands.push({ yCenter: cur.y, startTime: cur.times[0], endTime: cur.times[1] });
      continue;
    }
    const next = timeLines[i + 1];
    if (
      next &&
      next.times.length === 1 &&
      next.times[0] > cur.times[0] &&
      next.y - cur.y <= 55
    ) {
      rawBands.push({
        yCenter: (cur.y + next.y) / 2,
        startTime: cur.times[0],
        endTime: next.times[0],
      });
      i += 1;
    } else {
      rawBands.push({ yCenter: cur.y, startTime: cur.times[0], endTime: '' });
    }
  }

  if (rawBands.length === 0) return [];

  const avgStep =
    rawBands.length >= 2
      ? (rawBands[rawBands.length - 1].yCenter - rawBands[0].yCenter) / (rawBands.length - 1)
      : 90;

  return rawBands.map((b, idx) => {
    const prevY = idx > 0 ? rawBands[idx - 1].yCenter : b.yCenter - avgStep;
    const nextY = idx + 1 < rawBands.length ? rawBands[idx + 1].yCenter : b.yCenter + avgStep;
    return {
      yCenter: b.yCenter,
      yTop: Math.max(minY, (prevY + b.yCenter) / 2),
      yBottom: (b.yCenter + nextY) / 2,
      startTime: b.startTime,
      endTime: b.endTime,
    };
  });
}

function parseCellLinesIntoLessonFields(
  cellLines: string[],
  fallbackStart = '',
  fallbackEnd = ''
): {
  period: string;
  subject: string;
  room: string;
  teacher: string;
  startTime: string;
  endTime: string;
} {
  const joined = cellLines.join(' | ');
  const timeMatches = Array.from(joined.matchAll(/\b([0-2]?[0-9][:.][0-5][0-9])\b/g))
    .map((m) => normalizeTimetableTime(m[1]))
    .filter(Boolean);

  let period = '';
  const subjectParts: string[] = [];
  let room = '';
  let teacher = '';

  for (const rawLn of cellLines) {
    const cleanLn = rawLn.trim().replace(/\s+/g, ' ');
    if (!cleanLn) continue;
    if (/^[0-2]?[0-9][:.][0-5][0-9](?:\s*[-–—]\s*[0-2]?[0-9][:.][0-5][0-9])?$/.test(cleanLn)) {
      continue;
    }
    const pMatch = /^(P[0-9]{1,2}|Period\s*[0-9]{1,2}|AM\s*Reg|PM\s*Reg|Reg)$/i.exec(cleanLn);
    if (pMatch && !period) {
      period = pMatch[1];
      continue;
    }

    // Room | Teacher or OCR-degraded Room+Teacher
    const split = splitRoomAndTeacher(cleanLn);
    if (split.matched) {
      if (split.room && !room) room = split.room;
      if (split.teacher && !teacher) teacher = split.teacher;
      continue;
    }

    // Explicit room prefix ("ROOM 46", "Rm 32", "okm B12")
    if (/^(?:okm|o\.?k\.?m\.?|rm\.?|room)\s*[:.\-]?\s*\S+/i.test(cleanLn) && !room) {
      room = normalizeImportedRoom(cleanLn);
      continue;
    }

    // Named venue ("Main Staff Room", "SPORTS / FIELD", "Sports Field")
    // Allow wrapped subject continuations (e.g. "Theatre Studies", "Sports Science") to stay in subjectParts.
    const looksLikeSubjectWrap =
      subjectParts.length > 0 &&
      !teacher &&
      !room &&
      (/(?:&|\band|\bof|\bfor|\bin|-)$/i.test(subjectParts[subjectParts.length - 1]) ||
        /\b(?:catering|cert|certificate|wellbeing|technology|studies|science|education|arts?|skills|nutrition)\b/i.test(
          cleanLn
        ));

    if (!looksLikeSubjectWrap && subjectParts.length > 0 && isNamedVenueText(cleanLn) && !room) {
      room = normalizeImportedRoom(cleanLn);
      continue;
    }

    // Bare room code once subject has already been seen
    if (
      subjectParts.length > 0 &&
      /^[A-Z]{1,3}[0-9]{1,3}$|^[0-9]{1,3}[A-Za-z]?$/.test(cleanLn) &&
      !room
    ) {
      room = normalizeImportedRoom(cleanLn);
      continue;
    }

    // Otherwise belongs to subject (supports wrapped 2-line subjects like "Hospitality & / Catering")
    if (!room && !teacher) {
      const cleanedSubjPart = cleanLn
        .replace(/\b[0-2]?[0-9][:.][0-5][0-9]\b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanedSubjPart) subjectParts.push(cleanedSubjPart);
    }
  }

  const subject = subjectParts.join(' ').trim().slice(0, LIMITS.TIMETABLE_SUBJECT_MAX);
  return {
    period,
    subject,
    room: normalizeImportedRoom(room),
    teacher: teacher.slice(0, LIMITS.TIMETABLE_TEACHER_MAX),
    startTime: timeMatches[0] || fallbackStart,
    endTime: timeMatches[1] || fallbackEnd,
  };
}

function parseColumnGridTimetable(
  words: ExtractedWord[],
  defaultWeek: TimetableWeekCode,
  externalTimeBands: RowTimeBand[] = [],
  options?: {
    referenceDate?: string;
    monthYearHint?: { month?: number; year?: number };
  }
): {
  lessons: TimetableScannedLesson[];
  matchedDates: TimetableMatchedDate[];
  columnsUsed: number;
  timeBands: RowTimeBand[];
} {
  const lines = groupWordsIntoLines(words);
  const referenceDate =
    options?.referenceDate && PATTERNS.DATE.test(options.referenceDate)
      ? options.referenceDate
      : getTodayISO();

  // Find a horizontal header line with >= 3 distinct weekdays at distinct X columns
  let headerLineY = 0;
  let colCenters: Array<{ day: TimetableDayNumber; cx: number }> = [];

  for (const ln of lines.slice(0, Math.min(lines.length, 48))) {
    const hits: Array<{ day: TimetableDayNumber; cx: number }> = [];
    for (const w of ln.words) {
      const clean = w.text.replace(/[^A-Za-z]/g, '');
      const matched = GRID_DAY_PATTERNS.find((d) => d.regex.test(clean));
      if (matched && !hits.some((h) => h.day === matched.day)) {
        hits.push({ day: matched.day, cx: w.cx });
      }
    }
    if (hits.length >= 3) {
      const ordered = [...hits].sort((a, b) => a.cx - b.cx);
      const strictlyIncreasing = ordered.every((h, idx) => idx === 0 || h.day > ordered[idx - 1].day);
      if (strictlyIncreasing && ordered.length > colCenters.length) {
        headerLineY = ln.y;
        colCenters = ordered;
      }
    }
  }

  if (colCenters.length < 3) {
    return { lessons: [], matchedDates: [], columnsUsed: 0, timeBands: [] };
  }

  const colGap =
    colCenters.length >= 2
      ? (colCenters[colCenters.length - 1].cx - colCenters[0].cx) / (colCenters.length - 1)
      : 120;
  const leftMargin = Math.max(0, colCenters[0].cx - colGap * 0.52);

  // Detect per-column header dates (e.g. "Mon 14 Dec", "14/12", or "Mon 14" under month header)
  const colDates = new Map<TimetableDayNumber, string>();
  const matchedDates: TimetableMatchedDate[] = [];
  for (const col of colCenters) {
    const headerBandWords = words
      .filter(
        (w) =>
          w.cy >= headerLineY - 22 &&
          w.cy <= headerLineY + 46 &&
          Math.abs(w.cx - col.cx) <= colGap * 0.48
      )
      .sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
    const headerText = headerBandWords.map((w) => w.text).join(' ').trim();
    if (!headerText) continue;
    const colIso = parsePrintedCalendarDateToISO(
      headerText,
      referenceDate,
      options?.monthYearHint
    );
    if (colIso && getWeekdayNumber(colIso) === col.day) {
      colDates.set(col.day, colIso);
      if (!matchedDates.some((m) => m.date === colIso)) {
        matchedDates.push({ date: colIso, day: col.day });
      }
    }
  }

  // Extract time bands from the left time column (or fall back to shared outer left column)
  const localTimeBands = extractRowTimeBands(words, headerLineY + 4, leftMargin + 4);
  const activeTimeBands = localTimeBands.length >= 2 ? localTimeBands : externalTimeBands;

  // Detect horizontal full-width Break / Lunch banners spanning across columns
  const belowHeaderLines = groupWordsIntoLines(words.filter((w) => w.cy > headerLineY + 6));
  const dividerYs: number[] = [];
  for (const ln of belowHeaderLines) {
    if (ln.words.length === 0) continue;
    const minX = Math.min(...ln.words.map((w) => w.x0));
    const maxX = Math.max(...ln.words.map((w) => w.x1));
    const spanW = maxX - minX;
    const isBreakBanner =
      /^(?:break|lunch|recess)\b/i.test(ln.text.trim()) &&
      (spanW > colGap * 1.15 || /\b[0-2]?[0-9][:.][0-5][0-9]\b/.test(ln.text));
    if (isBreakBanner) {
      dividerYs.push(ln.y);
    }
  }

  const lessons: TimetableScannedLesson[] = [];
  const colWords = new Map<TimetableDayNumber, ExtractedWord[]>();
  for (const col of colCenters) colWords.set(col.day, []);

  for (const w of words) {
    if (w.cy <= headerLineY + 6 || w.cx < leftMargin) continue;
    // Skip words sitting directly on a full-width Break / Lunch divider banner
    if (dividerYs.some((dy) => Math.abs(w.cy - dy) <= 12)) continue;

    let bestCol = colCenters[0];
    let bestDist = Math.abs(w.cx - bestCol.cx);
    for (let i = 1; i < colCenters.length; i++) {
      const d = Math.abs(w.cx - colCenters[i].cx);
      if (d < bestDist) {
        bestDist = d;
        bestCol = colCenters[i];
      }
    }
    colWords.get(bestCol.day)?.push(w);
  }

  for (const col of colCenters) {
    const colList = colWords.get(col.day) || [];
    if (colList.length === 0) continue;
    const colSourceDate = colDates.get(col.day);

    // Strategy 1: If row time bands exist, slice each period row cleanly by its [yTop, yBottom]
    if (activeTimeBands.length >= 2) {
      for (const band of activeTimeBands) {
        const bandWords = colList.filter((w) => w.cy >= band.yTop && w.cy <= band.yBottom);
        if (bandWords.length === 0) continue;
        const bandLines = groupWordsIntoLines(bandWords).map((ln) => ln.text);
        const parsed = parseCellLinesIntoLessonFields(bandLines, band.startTime, band.endTime);
        if (!parsed.subject) continue;
        const sanitized = sanitizeTimetableLesson(
          {
            id: makeSafeId('lsn'),
            week: defaultWeek,
            day: col.day,
            period: parsed.period,
            startTime: parsed.startTime,
            endTime: parsed.endTime,
            subject: parsed.subject,
            room: parsed.room,
            teacher: parsed.teacher,
            kind: inferTimetableKindFromText(parsed.subject, parsed.period),
          },
          defaultWeek
        );
        if (sanitized) {
          lessons.push(colSourceDate ? { ...sanitized, sourceDate: colSourceDate } : sanitized);
        }
      }
      continue;
    }

    // Strategy 2 Fallback: adaptive gap + break-divider clustering when no left time column exists
    const colLines = groupWordsIntoLines(colList);
    if (colLines.length === 0) continue;

    const gapHeights: number[] = [];
    for (let i = 1; i < colLines.length; i++) {
      gapHeights.push(colLines[i].y - colLines[i - 1].y);
    }
    gapHeights.sort((a, b) => a - b);
    const typicalStep = gapHeights[Math.floor(gapHeights.length * 0.45)] || 22;

    const blocks: string[][] = [];
    let currentBlock: string[] = [];

    for (let i = 0; i < colLines.length; i++) {
      const txt = colLines[i].text;
      const curY = colLines[i].y;
      const prevY = i > 0 ? colLines[i - 1].y : curY;
      const crossedDivider = i > 0 && dividerYs.some((dy) => prevY < dy && curY > dy);
      const bigGap = i > 0 && curY - prevY > typicalStep * 1.65;
      const startsNewWithTime =
        currentBlock.length >= 2 &&
        /\b[0-2]?[0-9][:.;][0-5][0-9]\b/.test(txt) &&
        !currentBlock.some((l) => /\b[0-2]?[0-9][:.;][0-5][0-9]\b/.test(l));

      if ((crossedDivider || bigGap || startsNewWithTime) && currentBlock.length > 0) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
      currentBlock.push(txt);
    }
    if (currentBlock.length > 0) blocks.push(currentBlock);

    for (const block of blocks) {
      const parsed = parseCellLinesIntoLessonFields(block);
      if (!parsed.subject) continue;
      const sanitized = sanitizeTimetableLesson(
        {
          id: makeSafeId('lsn'),
          week: defaultWeek,
          day: col.day,
          period: parsed.period,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
          subject: parsed.subject,
          room: parsed.room,
          teacher: parsed.teacher,
          kind: inferTimetableKindFromText(parsed.subject, parsed.period),
        },
        defaultWeek
      );
      if (sanitized) {
        lessons.push(colSourceDate ? { ...sanitized, sourceDate: colSourceDate } : sanitized);
      }
    }
  }

  return { lessons, matchedDates, columnsUsed: colCenters.length, timeBands: localTimeBands };
}

/**
 * Detects side-by-side Two-Week sheets (both 2-column vertical card sheets AND
 * 10-column two-week grids) and returns the X coordinate separating Week A (left)
 * from Week B (right), or null for single-column / single-week sheets.
 */
function detectTwoWeekHorizontalSplit(
  words: ExtractedWord[],
  canvasWidth: number,
  canvasHeight: number
): number | null {
  if (words.length < 10 || canvasWidth <= 0) return null;
  const topCutoff = Math.max(420, Math.round(canvasHeight * 0.28));
  const topLines = groupWordsIntoLines(words.filter((w) => w.cy <= topCutoff));

  // Signal 1: "WEEK A / 1" on the left half and "WEEK B / 2" on the right half
  let leftWeekX: number | null = null;
  let rightWeekX: number | null = null;
  for (const ln of topLines) {
    for (let i = 0; i < ln.words.length - 1; i++) {
      const w1 = ln.words[i].text.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
      const w2 = ln.words[i + 1].text.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (w1 === 'week' || w1 === 'wk') {
        const cx = (ln.words[i].cx + ln.words[i + 1].cx) / 2;
        if ((w2 === 'A' || w2 === '1') && cx < canvasWidth * 0.48) {
          leftWeekX = cx;
        } else if ((w2 === 'B' || w2 === '2') && cx > canvasWidth * 0.5) {
          rightWeekX = cx;
        }
      }
    }
  }
  if (leftWeekX !== null && rightWeekX !== null && rightWeekX - leftWeekX > canvasWidth * 0.28) {
    return Math.round(canvasWidth * 0.5);
  }

  // Signal 2: Any duplicated weekday headers on the same horizontal row (left half + right half)
  for (const ln of groupWordsIntoLines(words)) {
    for (const pat of GRID_DAY_PATTERNS) {
      const hits = ln.words
        .filter((w) => pat.regex.test(w.text.replace(/[^A-Za-z0-9]/g, '')))
        .sort((a, b) => a.cx - b.cx);
      if (hits.length >= 2 && hits[hits.length - 1].cx - hits[0].cx > canvasWidth * 0.32) {
        const rightHitLeft = hits[hits.length - 1].x0;
        const clamped = Math.max(canvasWidth * 0.42, Math.min(canvasWidth * 0.56, rightHitLeft - 18));
        return Math.round(clamped);
      }
    }
  }

  // Signal 3: Empty vertical center gutter separating dense left & right columns + distinct Week text
  const hasWeekBWord = words.some((w) => /^(?:B|2)$/i.test(w.text.trim()) && w.cx > canvasWidth * 0.5);
  if (hasWeekBWord) {
    const leftCount = words.filter((w) => w.cx < canvasWidth * 0.44).length;
    const midCount = words.filter((w) => w.cx >= canvasWidth * 0.46 && w.cx <= canvasWidth * 0.54).length;
    const rightCount = words.filter((w) => w.cx > canvasWidth * 0.56).length;
    if (leftCount >= 12 && rightCount >= 12 && midCount <= Math.max(2, Math.round(words.length * 0.03))) {
      return Math.round(canvasWidth * 0.5);
    }
  }

  return null;
}

export async function scanTimetableOffline(
  file: File,
  hints: {
    rotation?: TimetableRotation;
    weekHint?: 'A' | 'B' | 'auto';
    weekStyle?: TimetableWeekStyle;
    dayHint?: TimetableDayNumber | 'auto';
    referenceDate?: string;
  },
  onProgress?: (info: OfflineOcrProgress) => void
): Promise<TimetableScanResult> {
  const colorCanvas = await createScaledCanvasForOcr(file, { minLongEdge: 1850, maxLongEdge: 2600 });
  const ocrCanvas = buildTimetableOcrCanvas(colorCanvas);

  try {
    const { text, words } = await runOcrOnCanvas(ocrCanvas, PSM.SPARSE_TEXT, onProgress);
    const orderedLines = groupWordsIntoLines(words).map((l) => l.text);
    const reconstructedText = orderedLines.length > 0 ? orderedLines.join('\n') : text;
    const defaultWeek: TimetableWeekCode = hints.weekHint === 'B' ? 'B' : 'A';
    const referenceDate =
      hints.referenceDate && PATTERNS.DATE.test(hints.referenceDate)
        ? hints.referenceDate
        : getTodayISO();

    let monthYearHint: { month?: number; year?: number } | undefined;
    for (const ln of orderedLines.slice(0, 10)) {
      const mh = extractMonthYearHint(ln);
      if (mh) {
        monthYearHint = mh;
        break;
      }
    }

    let chosenLessonsRaw: TimetableScannedLesson[] = [];
    let detectedRotFromContent: TimetableRotation = 'single';
    let detectedWeekStyle: TimetableWeekStyle = 'AB';
    let matchedDates: TimetableMatchedDate[] = [];

    const mergeMatchedDates = (lists: TimetableMatchedDate[][]): TimetableMatchedDate[] => {
      const seen = new Map<string, TimetableMatchedDate>();
      for (const list of lists) {
        for (const item of list) {
          if (item?.date && !seen.has(item.date)) {
            seen.set(item.date, item);
          }
        }
      }
      return Array.from(seen.values()).sort((a, b) => a.date.localeCompare(b.date));
    };

    const splitX =
      hints.weekHint !== 'A' && hints.weekHint !== 'B'
        ? detectTwoWeekHorizontalSplit(words, colorCanvas.width, colorCanvas.height)
        : null;

    if (splitX !== null) {
      const leftWords = words.filter((w) => w.cx < splitX);
      const rightWords = words.filter((w) => w.cx >= splitX);

      const leftLines = groupWordsIntoLines(leftWords).map((l) => l.text).join('\n');
      const rightLines = groupWordsIntoLines(rightWords).map((l) => l.text).join('\n');

      const leftStacked = parsePastedTimetableText(leftLines, 'A', referenceDate);
      const leftGrid = parseColumnGridTimetable(leftWords, 'A', [], {
        referenceDate,
        monthYearHint,
      });
      const leftUseGrid =
        leftGrid.columnsUsed >= 3 && leftGrid.lessons.length >= leftStacked.lessons.length;
      const leftLessons = leftUseGrid ? leftGrid.lessons : leftStacked.lessons;

      const rightStacked = parsePastedTimetableText(rightLines, 'B', referenceDate);
      const rightGrid = parseColumnGridTimetable(rightWords, 'B', leftGrid.timeBands, {
        referenceDate,
        monthYearHint,
      });
      const rightUseGrid =
        rightGrid.columnsUsed >= 3 && rightGrid.lessons.length >= rightStacked.lessons.length;
      const rightLessons = rightUseGrid ? rightGrid.lessons : rightStacked.lessons;

      chosenLessonsRaw = [
        ...leftLessons.map((l) => ({ ...l, week: 'A' as TimetableWeekCode })),
        ...rightLessons.map((l) => ({ ...l, week: 'B' as TimetableWeekCode })),
      ];
      detectedRotFromContent = 'two_week';
      detectedWeekStyle =
        leftStacked.detectedWeekStyle === '12' || rightStacked.detectedWeekStyle === '12'
          ? '12'
          : 'AB';
      matchedDates = mergeMatchedDates([
        leftUseGrid ? leftGrid.matchedDates : leftStacked.matchedDates,
        rightUseGrid ? rightGrid.matchedDates : rightStacked.matchedDates,
      ]);
    } else {
      const stackedParsed = parsePastedTimetableText(reconstructedText, defaultWeek, referenceDate);
      const gridParsed = parseColumnGridTimetable(words, defaultWeek, [], {
        referenceDate,
        monthYearHint,
      });
      const useGrid =
        gridParsed.columnsUsed >= 3 && gridParsed.lessons.length >= stackedParsed.lessons.length;
      chosenLessonsRaw = useGrid ? gridParsed.lessons : stackedParsed.lessons;
      detectedRotFromContent =
        stackedParsed.detectedRotation === 'two_week' ||
        chosenLessonsRaw.some((l) => l.week === 'B')
          ? 'two_week'
          : 'single';
      detectedWeekStyle = stackedParsed.detectedWeekStyle;
      matchedDates = useGrid ? gridParsed.matchedDates : stackedParsed.matchedDates;
    }

    // Collect any printed UK calendar dates from OCR day banners (both with & without year)
    if (matchedDates.length === 0) {
      const seenIso = new Set<string>();
      for (const ln of orderedLines) {
        if (/^(?:week\s*commencing|w\/c|term\b)/i.test(ln)) continue;
        if (/\b[0-9]{1,2}(?:st|nd|rd|th)?\s*[-–—]\s*[0-9]{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,14}\b/i.test(ln)) {
          continue;
        }
        const iso = parsePrintedCalendarDateToISO(ln, referenceDate, monthYearHint);
        if (!iso || seenIso.has(iso)) continue;
        const wd = getWeekdayNumber(iso);
        if (wd) {
          seenIso.add(iso);
          matchedDates.push({ date: iso, day: wd });
        }
      }
      matchedDates.sort((a, b) => a.date.localeCompare(b.date));
    }

    const finalRotation: TimetableRotation =
      hints.rotation || detectedRotFromContent;

    const cleanedLessons: TimetableScannedLesson[] = deduplicateTimetableLessons(
      chosenLessonsRaw.map((l) => ({
        ...l,
        week:
          hints.weekHint === 'A' || hints.weekHint === 'B'
            ? hints.weekHint
            : l.week,
        day: hints.dayHint && hints.dayHint !== 'auto' ? hints.dayHint : l.day,
        room: normalizeImportedRoom(l.room),
      })),
      finalRotation
    );

    // Hints extraction
    let studentNameHint = '';
    const studentMatch =
      /(?:timetable\s*[-–:]\s*|student\s*[:\-]\s*)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i.exec(
        reconstructedText
      ) || /^([A-Z][a-z]+)(?:'s|’s)\s+timetable\b/im.exec(reconstructedText);
    if (studentMatch) studentNameHint = studentMatch[1].trim().slice(0, 40);

    let labelHint = '';
    const formMatch = /\b(?:Year|Yr|Form|Tutor\s*Group)\s*[:\-]?\s*([0-9]{1,2}[A-Z0-9]{0,4})\b/i.exec(
      reconstructedText
    );
    if (formMatch) labelHint = formMatch[0].replace(/\s+/g, ' ').trim().slice(0, 60);

    let schoolNameHint = '';
    const schoolLine = orderedLines.find((l) =>
      /\b(?:High School|Grammar School|Academy|College|Comprehensive|School)\b/i.test(l)
    );
    if (schoolLine && schoolLine.length <= 80) schoolNameHint = schoolLine;

    const hasA = cleanedLessons.some((l) => l.week === 'A');
    const hasB = cleanedLessons.some((l) => l.week === 'B');
    const detectedWeek: TimetableScanResult['detectedWeek'] =
      hasA && hasB ? 'both' : hasB ? 'B' : hasA ? 'A' : 'unknown';

    const confidenceNote =
      cleanedLessons.length > 0
        ? `Read ${cleanedLessons.length} ${cleanedLessons.length === 1 ? 'slot' : 'slots'} offline in your browser (0 AI quota used).`
        : 'Offline reader could not extract structured lessons from that screenshot. Try Paste text or the manual AI fallback.';

    return {
      detectedRotation: finalRotation,
      detectedWeekStyle,
      detectedWeek,
      studentNameHint,
      labelHint,
      schoolNameHint,
      confidenceNote,
      matchedDates,
      lessons: cleanedLessons,
    };
  } finally {
    releaseCanvas(colorCanvas);
    releaseCanvas(ocrCanvas);
  }
}

export function parseHospitalLetterText(
  rawText: string,
  mode: 'appointment' | 'archive' = 'appointment'
): OCRScanResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

  const monthNumByName: Record<string, number> = {
    january: 1,
    jan: 1,
    february: 2,
    feb: 2,
    march: 3,
    mar: 3,
    april: 4,
    apr: 4,
    may: 5,
    june: 6,
    jun: 6,
    july: 7,
    jul: 7,
    august: 8,
    aug: 8,
    september: 9,
    sep: 9,
    sept: 9,
    october: 10,
    oct: 10,
    november: 11,
    nov: 11,
    december: 12,
    dec: 12,
  };

  interface DateCandidate {
    iso: string;
    apptScore: number;
    letterScore: number;
    line: string;
  }

  const candidates: DateCandidate[] = [];

  lines.forEach((ln, idx) => {
    const lower = ln.toLowerCase();
    const isDob = /\b(d\.?o\.?b|date\s*of\s*birth|birth\s*date|born)\b/.test(lower);
    if (isDob) return; // Never mistake patient's Date of Birth for a letter or appointment date

    const isIssueContext = /\b(printed|letter\s*dated|date\s*of\s*letter|date\s*sent|issued|our\s*ref|dictated|typed|written)\b/.test(
      lower
    ) || /^(?:date|dated)\s*[:\-]/i.test(ln.trim());
    const isApptContext = /\b(appointment|clinic\s*date|attend|booked|admission|surgery|operation|scan\s*date|assessment|visit|scheduled|on\s+(?:mon|tue|wed|thu|fri|sat|sun))/i.test(
      lower
    );
    const isHeaderRegion = idx < 12;

    const apptBaseScore = (isApptContext ? 6 : 0) - (isIssueContext ? 10 : 0);
    const letterBaseScore =
      (isIssueContext ? 8 : 0) + (isHeaderRegion ? 3 : 0) - (isApptContext ? 7 : 0);

    // Match DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY
    for (const m of ln.matchAll(/\b([0-3]?[0-9])[\/\-.]([0-1]?[0-9])[\/\-.]((?:19|20)[0-9]{2})\b/g)) {
      const iso = formatISODate(Number(m[3]), Number(m[2]), Number(m[1]));
      if (iso) {
        candidates.push({
          iso,
          apptScore: apptBaseScore + 2,
          letterScore: letterBaseScore + 2,
          line: ln,
        });
      }
    }

    // Match "14 September 2026" or "14th Sep 2026"
    for (const m of ln.matchAll(
      /\b([0-3]?[0-9])(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+((?:19|20)[0-9]{2})\b/gi
    )) {
      const month = monthNumByName[m[2].toLowerCase()];
      if (month) {
        const iso = formatISODate(Number(m[3]), month, Number(m[1]));
        if (iso) {
          candidates.push({
            iso,
            apptScore: apptBaseScore + 3,
            letterScore: letterBaseScore + 3,
            line: ln,
          });
        }
      }
    }
  });

  const bestAppt = [...candidates].sort((a, b) => b.apptScore - a.apptScore)[0];
  const bestLetter = [...candidates].sort((a, b) => b.letterScore - a.letterScore)[0];

  const letterDate =
    bestLetter && bestLetter.letterScore >= 2
      ? bestLetter.iso
      : mode === 'archive' && bestLetter
        ? bestLetter.iso
        : '';

  const startDate =
    bestAppt && bestAppt.apptScore >= 1
      ? bestAppt.iso
      : mode === 'appointment' && bestAppt
        ? bestAppt.iso
        : '';

  // Time extraction (prefer lines near appointment / bestAppt)
  const parseTimeToken = (rawHour: string, rawMin: string, meridiem?: string): string => {
    let h = Number(rawHour);
    const m = Number(rawMin);
    if (!Number.isInteger(h) || !Number.isInteger(m) || m < 0 || m > 59) return '';
    const mer = (meridiem || '').toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    if (h < 0 || h > 23) return '';
    const formatted = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return PATTERNS.TIME.test(formatted) ? formatted : '';
  };

  let startTime = '';
  let endTime = '';
  const timeLines = [
    ...(bestAppt ? [bestAppt.line] : []),
    ...lines.filter((l) => /\b(time|appointment|at|arrive)\b/i.test(l)),
  ];
  for (const tl of timeLines) {
    const matches = Array.from(
      tl.matchAll(/\b([0-2]?[0-9])[:.]([0-5][0-9])\s*(am|pm)?\b/gi)
    )
      .map((m) => parseTimeToken(m[1], m[2], m[3]))
      .filter(Boolean);
    if (matches.length > 0) {
      startTime = matches[0];
      if (matches[1]) endTime = matches[1];
      break;
    }
  }

  // Hospital / Trust
  const hospitalLine =
    lines.find((l) => /\bNHS\s*(?:Foundation\s*)?Trust\b/i.test(l) && l.length <= 120) ||
    lines.find((l) => /\b(?:Hospital|Infirmary|Medical\s*Centre|Health\s*Centre)\b/i.test(l) && l.length <= 120) ||
    '';
  const hospital = hospitalLine.slice(0, LIMITS.LETTER_HOSPITAL_MAX);

  // Department / Clinic
  let department = '';
  const deptLabeled = lines.find((l) => /^(?:Department|Clinic|Specialty|Service)\s*[:\-]\s*/i.test(l));
  if (deptLabeled) {
    department = deptLabeled
      .replace(/^(?:Department|Clinic|Specialty|Service)\s*[:\-]\s*/i, '')
      .trim()
      .slice(0, LIMITS.LETTER_DEPARTMENT_MAX);
  } else {
    const deptGuess = lines.find((l) =>
      /\b(?:Outpatients|Paediatrics|Pediatrics|Orthopaedics|Orthopedics|ENT|Audiology|Ophthalmology|Physiotherapy|Dermatology|Cardiology|Neurology|Radiology|Ultrasound|X-Ray|Dental|Fracture\s*Clinic|Antenatal|Maternity|Endocrinology|Urology|Gynaecology)\b/i.test(
        l
      )
    );
    if (deptGuess) department = deptGuess.slice(0, LIMITS.LETTER_DEPARTMENT_MAX);
  }

  // Location / Ward / Postcode
  const locLabeled = lines.find((l) => /^(?:Location|Venue|Where|Ward|Clinic\s*Room)\s*[:\-]\s*/i.test(l));
  const postcodeLine = lines.find((l) =>
    /\b[A-Z]{1,2}[0-9][A-Z0-9]?\s+[0-9][A-Z]{2}\b/.test(l) && !/sender|return\s*to/i.test(l)
  );
  const location = (
    locLabeled
      ? locLabeled.replace(/^(?:Location|Venue|Where|Ward|Clinic\s*Room)\s*[:\-]\s*/i, '').trim()
      : postcodeLine || hospital
  ).slice(0, LIMITS.EVENT_LOCATION_MAX);

  // Clinician
  let clinician = '';
  const clinMatch =
    /(?:Clinician|Consultant|Doctor|Doctor's\s*Name|With|Seeing)\s*[:\-]\s*([^\n,;]{3,60})/i.exec(
      rawText
    ) || /\b((?:Dr|Prof|Mr|Mrs|Ms|Miss)\.?\s+[A-Z][a-zA-Z\-']+(?:\s+[A-Z][a-zA-Z\-']+)?)/.exec(rawText);
  if (clinMatch) {
    clinician = clinMatch[1].trim().slice(0, LIMITS.EVENT_CLINICIAN_MAX);
  }

  // Patient name
  let patientName = '';
  const patientMatch =
    /(?:Patient\s*(?:Name)?|Name)\s*[:\-]\s*([A-Z][a-zA-Z\-']+(?:\s+[A-Z][a-zA-Z\-']+){0,3})/i.exec(
      rawText
    ) ||
    /Dear\s+(?:Parent\s*\/\s*Carer\s*of\s+)?([A-Z][a-zA-Z\-']+(?:\s+[A-Z][a-zA-Z\-']+){1,2})/i.exec(
      rawText
    );
  if (patientMatch) {
    const candidate = patientMatch[1].trim();
    if (!/^(?:Sir|Madam|Patient|Parent|Carer)/i.test(candidate)) {
      patientName = candidate.slice(0, LIMITS.LETTER_PATIENT_MAX);
    }
  }

  // Booking Ref / UBRN / Hospital No
  let referenceNumber = '';
  const refMatch =
    /(?:UBRN|Booking\s*Ref(?:erence)?|Appointment\s*Ref(?:erence)?|Hospital\s*(?:No|Number)|NHS\s*(?:No|Number)|PAS\s*ID|Ref(?:erence)?)\s*[:#\-]?\s*([A-Z0-9\- ]{4,28})/i.exec(
      rawText
    );
  if (refMatch) {
    referenceNumber = refMatch[1].trim().slice(0, LIMITS.LETTER_REFERENCE_MAX);
  }

  // Phone number
  let contactPhone = '';
  const phoneMatch = /(?:\+44\s?|0)(?:1|2|3|7|8)[0-9]{2,3}[\s\-]?[0-9]{3}[\s\-]?[0-9]{3,4}/.exec(
    rawText
  );
  if (phoneMatch) {
    contactPhone = phoneMatch[0].replace(/\s+/g, ' ').trim().slice(0, LIMITS.LETTER_PHONE_MAX);
  }

  // Checklist preparation hints
  const prepKeywords =
    /\b(fast|fasting|eat|drink|bladder|bring|medication|prescription|urine|sample|arrive\s+[0-9]+|glasses|inhaler|appointment\s+letter|x-ray|scan)\b/i;
  const checklist: string[] = [];
  if (mode === 'appointment') {
    for (const ln of lines) {
      if (ln.length < 10 || ln.length > 140) continue;
      if (prepKeywords.test(ln) && !checklist.includes(ln)) {
        checklist.push(ln.replace(/^[•\-*]\s*/, '').slice(0, LIMITS.CHECKLIST_TEXT_MAX));
        if (checklist.length >= 6) break;
      }
    }
  }

  // Detect correspondence category
  let letterCategory: NonNullable<OCRScanResult['letterCategory']> =
    mode === 'archive' ? 'other' : 'appointment';
  if (/\b(discharge\s*(?:summary|letter|notification)|ward\s+discharge)\b/i.test(rawText)) {
    letterCategory = 'discharge';
  } else if (
    /\b(test\s+results?|blood\s+test|x-?ray\s+report|mri\s+report|ct\s+report|scan\s+results?|pathology|laboratory\s+results?|audiology\s+results?|normal\s+findings|no\s+abnormality)\b/i.test(
      rawText
    )
  ) {
    letterCategory = 'result';
  } else if (
    /\b(referral\s+letter|thank\s+you\s+for\s+referring|we\s+have\s+referred|gp\s+referral|referred\s+to)\b/i.test(
      rawText
    )
  ) {
    letterCategory = 'referral';
  } else if (
    /\b(clinic\s+letter|follow[- ]?up\s+letter|outpatient\s+letter|thank\s+you\s+for\s+attending|seen\s+in\s+(?:the\s+)?clinic|dictated|cc\s*:|dear\s+dr)\b/i.test(
      rawText
    )
  ) {
    letterCategory = 'clinical';
  } else if (
    /\b(invitation\s+to\s+attend|you\s+have\s+an\s+appointment|appointment\s+has\s+been\s+(?:made|booked|arranged)|please\s+attend)\b/i.test(
      rawText
    )
  ) {
    letterCategory = 'appointment';
  }

  const suffixByCategory: Record<NonNullable<OCRScanResult['letterCategory']>, string> = {
    appointment: 'Appointment',
    clinical: 'Clinic Letter',
    result: 'Results',
    referral: 'Referral',
    discharge: 'Discharge Summary',
    other: 'Letter',
  };
  const suffix = suffixByCategory[letterCategory];
  const titleBase = department
    ? `${department} ${suffix}`
    : hospital
      ? `${hospital} ${suffix}`
      : `Hospital ${suffix}`;

  const summaryLines = lines.slice(0, 12).join('\n').slice(0, LIMITS.LETTER_SUMMARY_MAX);
  const foundAnyDate = mode === 'archive' ? Boolean(letterDate || startDate) : Boolean(startDate || letterDate);
  const confidenceNote = foundAnyDate
    ? 'Extracted offline from your letter (0 AI quota used). Please check the date and details before saving.'
    : mode === 'archive'
      ? 'Read letter text offline, but no clear letter date stood out. Enter the letter date manually or try the AI fallback button.'
      : 'Read letter text offline, but no clear appointment date stood out. Enter the date manually or try the AI fallback button.';

  return {
    title: titleBase.slice(0, LIMITS.EVENT_TITLE_MAX),
    startDate: mode === 'archive' ? '' : startDate,
    letterDate: letterDate || (mode === 'archive' ? startDate : ''),
    letterCategory,
    startTime: mode === 'archive' ? '' : startTime,
    endTime: mode === 'archive' ? '' : endTime,
    hospital,
    department,
    location,
    clinician,
    patientName,
    referenceNumber,
    contactPhone,
    checklist,
    notes: '',
    extractedSummary: summaryLines,
    searchableText: rawText.trim().slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX),
    confidenceNote,
  };
}

async function renderPdfPageToTempCanvas(file: File, pageNum = 1): Promise<{ canvas: HTMLCanvasElement; pageCount: number }> {
  const pdfjs = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const canvas = document.createElement('canvas');
  try {
    const pageCount = Math.max(1, Math.min(LIMITS.LETTER_PAGE_COUNT_MAX, pdf.numPages || 1));
    const page = await pdf.getPage(Math.min(pageNum, pageCount));
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.2, 1650 / Math.max(baseViewport.width, baseViewport.height, 1));
    const viewport = page.getViewport({ scale: Math.max(1.1, targetScale) });

    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas unavailable.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    return { canvas, pageCount };
  } finally {
    await loadingTask.destroy();
  }
}

export interface OfflineLetterPageSource {
  file?: File;
  canvas?: HTMLCanvasElement;
  dataUrl?: string;
}

export async function extractTextFromLetterPagesOffline(
  pages: OfflineLetterPageSource[],
  startPageNumber = 1,
  onProgress?: (info: OfflineOcrProgress) => void
): Promise<string> {
  const pageTexts: string[] = [];
  const total = Math.max(1, pages.length);

  for (let i = 0; i < pages.length; i++) {
    const pageNum = startPageNumber + i;
    const p = pages[i];
    const src = p.canvas || p.file || p.dataUrl;
    if (!src) continue;

    onProgress?.({
      status: total > 1 ? `Reading page ${pageNum}` : 'Reading letter offline',
      progress: i / total,
    });

    const colorCanvas = await createScaledCanvasForOcr(src, { minLongEdge: 1550, maxLongEdge: 2200 });
    const ocrCanvas = buildContrastOcrCanvas(colorCanvas);
    try {
      const { text } = await runOcrOnCanvas(ocrCanvas, PSM.AUTO, (inner) => {
        onProgress?.({
          status:
            total > 1
              ? `Reading page ${pageNum} (${i + 1}/${total})`
              : inner.status,
          progress: (i + inner.progress) / total,
        });
      });
      if (text.trim()) {
        pageTexts.push(`[Page ${pageNum}]\n${text.trim()}`);
      }
    } finally {
      releaseCanvas(colorCanvas);
      releaseCanvas(ocrCanvas);
    }
  }

  return pageTexts.join('\n\n').slice(0, LIMITS.LETTER_SEARCH_TEXT_MAX);
}

export async function scanHospitalLetterOffline(
  input: {
    file?: File;
    canvas?: HTMLCanvasElement;
    dataUrl?: string;
    pages?: OfflineLetterPageSource[];
  },
  onProgress?: (info: OfflineOcrProgress) => void,
  mode: 'appointment' | 'archive' = 'appointment'
): Promise<{ result: OCRScanResult; usedPdfTextLayer: boolean }> {
  if (input.file && resolveLetterMimeType(input.file) === 'application/pdf') {
    onProgress?.({ status: 'Reading PDF text layer offline', progress: 0.35 });
    try {
      const pdfText = await extractPdfTextLayer(input.file, LIMITS.LETTER_STORED_PAGES_MAX);
      if (pdfText.hasDigitalText) {
        onProgress?.({ status: 'Parsed PDF text offline', progress: 1 });
        return {
          result: parseHospitalLetterText(pdfText.text, mode),
          usedPdfTextLayer: true,
        };
      }
    } catch {
      // Fall through to rendered pages / canvas OCR
    }

    if (input.pages && input.pages.length > 0) {
      const fullText = await extractTextFromLetterPagesOffline(input.pages, 1, onProgress);
      return {
        result: parseHospitalLetterText(fullText, mode),
        usedPdfTextLayer: false,
      };
    }

    const { canvas } = await renderPdfPageToTempCanvas(input.file, 1);
    const ocrCanvas = buildContrastOcrCanvas(canvas);
    try {
      const { text } = await runOcrOnCanvas(ocrCanvas, PSM.AUTO, onProgress);
      const tagged = text.trim() ? `[Page 1]\n${text.trim()}` : '';
      return {
        result: parseHospitalLetterText(tagged, mode),
        usedPdfTextLayer: false,
      };
    } finally {
      releaseCanvas(canvas);
      releaseCanvas(ocrCanvas);
    }
  }

  if (input.pages && input.pages.length > 0) {
    const fullText = await extractTextFromLetterPagesOffline(input.pages, 1, onProgress);
    if (!fullText && !input.canvas && !input.file && !input.dataUrl) {
      return {
        result: parseHospitalLetterText('', mode),
        usedPdfTextLayer: false,
      };
    }
    return {
      result: parseHospitalLetterText(fullText, mode),
      usedPdfTextLayer: false,
    };
  }

  const src = input.canvas || input.file || input.dataUrl;
  if (!src) {
    throw new Error('No letter image provided for offline reading.');
  }

  const colorCanvas = await createScaledCanvasForOcr(src, { minLongEdge: 1550, maxLongEdge: 2200 });
  const ocrCanvas = buildContrastOcrCanvas(colorCanvas);
  try {
    const { text } = await runOcrOnCanvas(ocrCanvas, PSM.AUTO, onProgress);
    const tagged = text.trim() ? `[Page 1]\n${text.trim()}` : '';
    return {
      result: parseHospitalLetterText(tagged, mode),
      usedPdfTextLayer: false,
    };
  } finally {
    releaseCanvas(colorCanvas);
    releaseCanvas(ocrCanvas);
  }
}

export interface IngredientsOcrResult {
  text: string;
  items: string[];
  note: string;
}

export function parseIngredientsOcrText(rawText: string): IngredientsOcrResult {
  const HEADER_ONLY =
    /^(?:ingredients?|what\s+to\s+bring|you\s+will\s+need|shopping\s+list|equipment|utensils|method|hospitality\s*(?:&|and)?\s*catering|food\s*tech(?:nology)?|week\s*[ab12]?|lesson\s*\d*)$/i;

  const rawLines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/[|_=~]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2 && !HEADER_ONLY.test(line.replace(/[:\-]+$/, '').trim()));

  const cleanedItems = parseIngredientsLines(rawLines.join('\n')).filter(
    (item) => item.length >= 2 && /[a-zA-Z]{2}/.test(item)
  );
  const text = formatIngredientsText(cleanedItems);
  const items = parseIngredientsLines(text);

  return {
    text,
    items,
    note:
      items.length > 0
        ? `Read ${items.length} ingredient line${items.length === 1 ? '' : 's'} offline from screenshot.`
        : 'Could not read clear ingredient lines from that screenshot. Try cropping closer or typing them below.',
  };
}

export async function scanIngredientsScreenshotOffline(
  source: File | Blob | HTMLCanvasElement | string,
  onProgress?: (info: OfflineOcrProgress) => void
): Promise<IngredientsOcrResult> {
  const colorCanvas = await createScaledCanvasForOcr(source, { minLongEdge: 1200, maxLongEdge: 2200 });
  const ocrCanvas = buildContrastOcrCanvas(colorCanvas);
  try {
    const { text, words } = await runOcrOnCanvas(ocrCanvas, PSM.AUTO, onProgress);
    const orderedLines = groupWordsIntoLines(words).map((l) => l.text);
    const combined = orderedLines.length > 0 ? orderedLines.join('\n') : text;
    return parseIngredientsOcrText(combined);
  } finally {
    releaseCanvas(colorCanvas);
    releaseCanvas(ocrCanvas);
  }
}

