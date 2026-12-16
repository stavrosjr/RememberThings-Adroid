import { isUsableCanvas, releaseCanvas } from './letterUtils';

/**
 * Low-memory, pure client-side HTML5 Canvas document scan enhancement engine.
 * Uses downscaled illumination maps and in-place pixel updates (< 12 MB peak RAM
 * on mobile) with deterministic math (no AI image rewriting) so medical details,
 * NHS numbers, and appointment dates are never altered.
 */

export type ScanFilterMode = 'clean-colour' | 'bw' | 'greyscale' | 'original';

export type ScanCompressionProfile = 'document' | 'dense';

export const SCAN_COMPRESSION_PRESETS: Record<
  ScanCompressionProfile,
  { maxDim: number; jpegQuality: number }
> = {
  document: { maxDim: 1280, jpegQuality: 0.8 },
  dense: { maxDim: 1600, jpegQuality: 0.82 },
};

export interface NormPoint {
  /** Normalized X coordinate in [0, 1] */
  x: number;
  /** Normalized Y coordinate in [0, 1] */
  y: number;
}

/** Ordered clockwise: [topLeft, topRight, bottomRight, bottomLeft] */
export type QuadCorners = [NormPoint, NormPoint, NormPoint, NormPoint];

export const FULL_FRAME_CORNERS: QuadCorners = [
  { x: 0.02, y: 0.02 },
  { x: 0.98, y: 0.02 },
  { x: 0.98, y: 0.98 },
  { x: 0.02, y: 0.98 },
];

export const SCAN_FILTER_OPTIONS: Array<{
  id: ScanFilterMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'clean-colour',
    label: 'Clean colour',
    hint: 'Whitens paper & sharpens text while keeping logos and highlights',
  },
  {
    id: 'bw',
    label: 'Crisp B&W',
    hint: 'High-contrast flatbed scanner look for printed letters',
  },
  {
    id: 'greyscale',
    label: 'Greyscale',
    hint: 'Balanced monochrome with gentle auto-levels',
  },
  {
    id: 'original',
    label: 'Original',
    hint: 'Straightened & cropped without colour adjustments',
  },
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function rotateCanvas90(
  source: HTMLCanvasElement,
  clockwise = true
): HTMLCanvasElement {
  if (!isUsableCanvas(source)) return source;
  const out = document.createElement('canvas');
  out.width = source.height;
  out.height = source.width;
  const ctx = out.getContext('2d');
  if (!ctx) {
    releaseCanvas(out);
    return source;
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

/**
 * Lightweight heuristic to estimate bright paper document corners against a
 * darker desk/table background on a tiny 140px sample canvas.
 */
export function detectDocumentCorners(source: HTMLCanvasElement): QuadCorners {
  if (!isUsableCanvas(source)) {
    return FULL_FRAME_CORNERS.map((p) => ({ ...p })) as QuadCorners;
  }
  const maxSample = 140;
  const ratio = Math.min(1, maxSample / Math.max(source.width, source.height, 1));
  const w = Math.max(24, Math.round(source.width * ratio));
  const h = Math.max(24, Math.round(source.height * ratio));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  try {
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!ctx) return FULL_FRAME_CORNERS.map((p) => ({ ...p })) as QuadCorners;
    ctx.drawImage(source, 0, 0, w, h);

    const { data } = ctx.getImageData(0, 0, w, h);
    const lum = new Float32Array(w * h);

    let borderSum = 0;
    let borderCount = 0;
    let centerSum = 0;
    let centerCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC > 10 ? (maxC - minC) / maxC : 0;
        const paperScore = l * (1 - sat * 0.45);
        lum[y * w + x] = paperScore;

        const isBorder = x < 3 || y < 3 || x >= w - 3 || y >= h - 3;
        const isCenter = x >= w * 0.3 && x <= w * 0.7 && y >= h * 0.3 && y <= h * 0.7;
        if (isBorder) {
          borderSum += paperScore;
          borderCount++;
        } else if (isCenter) {
          centerSum += paperScore;
          centerCount++;
        }
      }
    }

    const borderMean = borderSum / Math.max(1, borderCount);
    const centerMean = centerSum / Math.max(1, centerCount);

    if (centerMean - borderMean < 24) {
      return [
        { x: 0.04, y: 0.04 },
        { x: 0.96, y: 0.04 },
        { x: 0.96, y: 0.96 },
        { x: 0.04, y: 0.96 },
      ];
    }

    const threshold = borderMean + (centerMean - borderMean) * 0.48;

    let bestTL = Infinity;
    let bestTR = -Infinity;
    let bestBR = -Infinity;
    let bestBL = Infinity;

    let tl = { x: Math.round(w * 0.05), y: Math.round(h * 0.05) };
    let tr = { x: Math.round(w * 0.95), y: Math.round(h * 0.05) };
    let br = { x: Math.round(w * 0.95), y: Math.round(h * 0.95) };
    let bl = { x: Math.round(w * 0.05), y: Math.round(h * 0.95) };
    let hits = 0;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (lum[y * w + x] < threshold) continue;
        let nBright = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (lum[(y + dy) * w + (x + dx)] >= threshold) nBright++;
          }
        }
        if (nBright < 6) continue;
        hits++;

        const sum = x + y;
        const diff = x - y;
        if (sum < bestTL) {
          bestTL = sum;
          tl = { x, y };
        }
        if (diff > bestTR) {
          bestTR = diff;
          tr = { x, y };
        }
        if (sum > bestBR) {
          bestBR = sum;
          br = { x, y };
        }
        if (diff < bestBL) {
          bestBL = diff;
          bl = { x, y };
        }
      }
    }

    if (hits / (w * h) < 0.14) {
      return [
        { x: 0.05, y: 0.05 },
        { x: 0.95, y: 0.05 },
        { x: 0.95, y: 0.95 },
        { x: 0.05, y: 0.95 },
      ];
    }

    const candidate: QuadCorners = [
      { x: clamp(tl.x / (w - 1), 0.01, 0.45), y: clamp(tl.y / (h - 1), 0.01, 0.45) },
      { x: clamp(tr.x / (w - 1), 0.55, 0.99), y: clamp(tr.y / (h - 1), 0.01, 0.45) },
      { x: clamp(br.x / (w - 1), 0.55, 0.99), y: clamp(br.y / (h - 1), 0.55, 0.99) },
      { x: clamp(bl.x / (w - 1), 0.01, 0.45), y: clamp(bl.y / (h - 1), 0.55, 0.99) },
    ];

    const area =
      0.5 *
      Math.abs(
        candidate[0].x * candidate[1].y -
          candidate[1].x * candidate[0].y +
          candidate[1].x * candidate[2].y -
          candidate[2].x * candidate[1].y +
          candidate[2].x * candidate[3].y -
          candidate[3].x * candidate[2].y +
          candidate[3].x * candidate[0].y -
          candidate[0].x * candidate[3].y
      );

    if (area < 0.18) {
      return [
        { x: 0.05, y: 0.05 },
        { x: 0.95, y: 0.05 },
        { x: 0.95, y: 0.95 },
        { x: 0.05, y: 0.95 },
      ];
    }

    return candidate;
  } finally {
    releaseCanvas(tmp);
  }
}

function solve8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > pivotVal) {
        pivotVal = v;
        pivotRow = r;
      }
    }
    if (pivotVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

function computeInverseHomography(
  dstW: number,
  dstH: number,
  srcPts: Array<{ x: number; y: number }>
): number[] | null {
  const dstPts = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }

  const h = solve8x8(A, b);
  if (!h) return null;
  return [...h, 1];
}

function isNearAxisAlignedCrop(corners: QuadCorners): boolean {
  const eps = 0.008;
  return (
    Math.abs(corners[0].y - corners[1].y) < eps &&
    Math.abs(corners[3].y - corners[2].y) < eps &&
    Math.abs(corners[0].x - corners[3].x) < eps &&
    Math.abs(corners[1].x - corners[2].x) < eps
  );
}

/**
 * Warps the 4-corner quadrilateral inside `source` into a flat rectangular canvas.
 * Caller owns the returned canvas and should call `releaseCanvas` when finished.
 */
export function warpPerspectiveCanvas(
  source: HTMLCanvasElement,
  corners: QuadCorners,
  maxDim = SCAN_COMPRESSION_PRESETS.document.maxDim
): HTMLCanvasElement {
  if (!isUsableCanvas(source)) {
    throw new Error('Source photo is no longer loaded.');
  }
  const sw = source.width;
  const sh = source.height;

  const pts = corners.map((p) => ({
    x: clamp(p.x, 0, 1) * (sw - 1),
    y: clamp(p.y, 0, 1) * (sh - 1),
  }));

  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);

  const rawW = Math.max(dist(pts[0], pts[1]), dist(pts[3], pts[2]), 32);
  const rawH = Math.max(dist(pts[0], pts[3]), dist(pts[1], pts[2]), 32);

  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
  const dw = Math.max(32, Math.round(rawW * scale));
  const dh = Math.max(32, Math.round(rawH * scale));

  const out = document.createElement('canvas');
  out.width = dw;
  out.height = dh;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  if (!outCtx) {
    releaseCanvas(out);
    throw new Error('Could not allocate canvas memory.');
  }

  // Fast native path when corners are already axis-aligned (zero pixel arrays allocated)
  if (isNearAxisAlignedCrop(corners)) {
    const sx = Math.min(pts[0].x, pts[3].x);
    const sy = Math.min(pts[0].y, pts[1].y);
    const cw = Math.max(1, Math.max(pts[1].x, pts[2].x) - sx);
    const ch = Math.max(1, Math.max(pts[2].y, pts[3].y) - sy);
    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, dw, dh);
    outCtx.drawImage(source, sx, sy, cw, ch, 0, 0, dw, dh);
    return out;
  }

  const H = computeInverseHomography(dw, dh, pts);
  if (!H) {
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    outCtx.fillStyle = '#FFFFFF';
    outCtx.fillRect(0, 0, dw, dh);
    outCtx.drawImage(
      source,
      minX,
      minY,
      Math.max(1, maxX - minX),
      Math.max(1, maxY - minY),
      0,
      0,
      dw,
      dh
    );
    return out;
  }

  const srcCtx = source.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) {
    releaseCanvas(out);
    throw new Error('Could not read source photo.');
  }
  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;
  const dstImg = outCtx.createImageData(dw, dh);
  const dstData = dstImg.data;

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const maxSX = sw - 1;
  const maxSY = sh - 1;

  for (let y = 0; y < dh; y++) {
    const rowX = h1 * y + h2;
    const rowY = h4 * y + h5;
    const rowW = h7 * y + h8;
    let dIdx = y * dw * 4;

    for (let x = 0; x < dw; x++) {
      const denom = h6 * x + rowW;
      if (Math.abs(denom) < 1e-8) {
        dstData[dIdx] = 255;
        dstData[dIdx + 1] = 255;
        dstData[dIdx + 2] = 255;
        dstData[dIdx + 3] = 255;
        dIdx += 4;
        continue;
      }

      const sx = (h0 * x + rowX) / denom;
      const sy = (h3 * x + rowY) / denom;

      const x0 = clamp(Math.floor(sx), 0, maxSX);
      const y0 = clamp(Math.floor(sy), 0, maxSY);
      const x1 = x0 < maxSX ? x0 + 1 : maxSX;
      const y1 = y0 < maxSY ? y0 + 1 : maxSY;

      const fx = clamp(sx - x0, 0, 1);
      const fy = clamp(sy - y0, 0, 1);
      const invFx = 1 - fx;
      const invFy = 1 - fy;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;

      dstData[dIdx] =
        (srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11 + 0.5) |
        0;
      dstData[dIdx + 1] =
        (srcData[i00 + 1] * w00 +
          srcData[i10 + 1] * w10 +
          srcData[i01 + 1] * w01 +
          srcData[i11 + 1] * w11 +
          0.5) |
        0;
      dstData[dIdx + 2] =
        (srcData[i00 + 2] * w00 +
          srcData[i10 + 2] * w10 +
          srcData[i01 + 2] * w01 +
          srcData[i11 + 2] * w11 +
          0.5) |
        0;
      dstData[dIdx + 3] = 255;
      dIdx += 4;
    }
  }

  outCtx.putImageData(dstImg, 0, 0);
  return out;
}

/**
 * Tiny Uint32Array summed-area table for downscaled canvases (<= 360px max dim,
 * where total sum <= 360*360*255 ≈ 3.3e7, well inside Uint32Array 4.29e9 limit).
 */
function buildSmallIntegralUint32(values: Uint8Array, w: number, h: number): Uint32Array {
  const stride = w + 1;
  const table = new Uint32Array(stride * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    const srcOff = (y - 1) * w;
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 1; x <= w; x++) {
      rowSum += values[srcOff + (x - 1)];
      table[dstOff + x] = table[prevOff + x] + rowSum;
    }
  }
  return table;
}

function querySmallMean(
  integral: Uint32Array,
  w: number,
  h: number,
  x: number,
  y: number,
  radius: number
): number {
  const stride = w + 1;
  const x0 = x - radius < 0 ? 0 : x - radius;
  const y0 = y - radius < 0 ? 0 : y - radius;
  const x1 = x + radius >= w ? w - 1 : x + radius;
  const y1 = y + radius >= h ? h - 1 : y + radius;
  const count = (x1 - x0 + 1) * (y1 - y0 + 1);
  const sum =
    integral[(y1 + 1) * stride + (x1 + 1)] -
    integral[y0 * stride + (x1 + 1)] -
    integral[(y1 + 1) * stride + x0] +
    integral[y0 * stride + x0];
  return sum / count;
}

/**
 * Applies a deterministic document scan look filter **in-place** on `canvas`
 * using tiny downscaled background maps so peak RAM stays minimal on mobile.
 */
export function applyScanFilterInPlace(
  canvas: HTMLCanvasElement,
  mode: ScanFilterMode
): HTMLCanvasElement {
  if (mode === 'original' || !isUsableCanvas(canvas)) return canvas;

  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  const n = w * h;

  if (mode === 'greyscale') {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const hist = new Uint32Array(256);

    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const g = (0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2] + 0.5) | 0;
      d[p] = g;
      hist[g]++;
    }

    const loTarget = n * 0.015;
    const hiTarget = n * 0.96;
    let acc = 0;
    let lo = 0;
    let hi = 255;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= loTarget) {
        lo = v;
        break;
      }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= hiTarget) {
        hi = v;
        break;
      }
    }
    const span = Math.max(24, hi - lo);
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      lut[v] = clamp(Math.round(((v - lo) / span) * 255), 0, 255);
    }
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const val = lut[d[p]];
      d[p] = val;
      d[p + 1] = val;
      d[p + 2] = val;
      d[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  if (mode === 'bw') {
    // Compute adaptive local mean on a small <= 320px buffer (~400 KB instead of ~25 MB)
    const maxBg = 320;
    const bgScale = Math.min(1, maxBg / Math.max(w, h, 1));
    const bw = Math.max(16, Math.round(w * bgScale));
    const bh = Math.max(16, Math.round(h * bgScale));

    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = bw;
    bgCanvas.height = bh;
    const meanGrid = new Uint8Array(bw * bh);
    try {
      const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
      if (bgCtx) {
        bgCtx.drawImage(canvas, 0, 0, bw, bh);
        const bd = bgCtx.getImageData(0, 0, bw, bh).data;
        const smallLum = new Uint8Array(bw * bh);
        for (let i = 0; i < bw * bh; i++) {
          const p = i * 4;
          smallLum[i] = (0.299 * bd[p] + 0.587 * bd[p + 1] + 0.114 * bd[p + 2] + 0.5) | 0;
        }
        const integral = buildSmallIntegralUint32(smallLum, bw, bh);
        const radius = clamp(Math.round(Math.min(bw, bh) * 0.032), 4, 14);
        for (let y = 0; y < bh; y++) {
          const row = y * bw;
          for (let x = 0; x < bw; x++) {
            meanGrid[row + x] = Math.max(1, Math.round(querySmallMean(integral, bw, bh, x, y, radius)));
          }
        }
      }
    } finally {
      releaseCanvas(bgCanvas);
    }

    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const sxStep = (bw - 1) / Math.max(1, w - 1);
    const syStep = (bh - 1) / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const gy = y * syStep;
      const y0 = gy | 0;
      const y1 = y0 + 1 < bh ? y0 + 1 : y0;
      const fy = gy - y0;
      const r0 = y0 * bw;
      const r1 = y1 * bw;
      let p = y * w * 4;

      for (let x = 0; x < w; x++) {
        const gx = x * sxStep;
        const x0 = gx | 0;
        const x1 = x0 + 1 < bw ? x0 + 1 : x0;
        const fx = gx - x0;

        const mTop = meanGrid[r0 + x0] + (meanGrid[r0 + x1] - meanGrid[r0 + x0]) * fx;
        const mBot = meanGrid[r1 + x0] + (meanGrid[r1 + x1] - meanGrid[r1 + x0]) * fx;
        const localMean = mTop + (mBot - mTop) * fy;

        const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
        const ratio = localMean > 1 ? lum / localMean : 1;

        let outVal: number;
        if (ratio <= 0.79) {
          outVal = 18;
        } else if (ratio >= 0.91) {
          outVal = 255;
        } else {
          const t = (ratio - 0.79) / (0.91 - 0.79);
          outVal = (18 + t * t * (3 - 2 * t) * 237 + 0.5) | 0;
        }
        d[p] = outVal;
        d[p + 1] = outVal;
        d[p + 2] = outVal;
        d[p + 3] = 255;
        p += 4;
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  // 'clean-colour': estimate uneven paper lighting on a tiny <= 180px buffer
  // (~200 KB total instead of ~75 MB of full-resolution Float64Arrays!)
  const maxBg = 180;
  const bgScale = Math.min(1, maxBg / Math.max(w, h, 1));
  const bw = Math.max(12, Math.round(w * bgScale));
  const bh = Math.max(12, Math.round(h * bgScale));
  const bgN = bw * bh;

  const refRGrid = new Uint8Array(bgN);
  const refGGrid = new Uint8Array(bgN);
  const refBGrid = new Uint8Array(bgN);

  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = bw;
  bgCanvas.height = bh;
  try {
    const bgCtx = bgCanvas.getContext('2d', { willReadFrequently: true });
    if (bgCtx) {
      bgCtx.drawImage(canvas, 0, 0, bw, bh);
      const bd = bgCtx.getImageData(0, 0, bw, bh).data;
      const sr = new Uint8Array(bgN);
      const sg = new Uint8Array(bgN);
      const sb = new Uint8Array(bgN);
      for (let i = 0; i < bgN; i++) {
        const p = i * 4;
        sr[i] = bd[p];
        sg[i] = bd[p + 1];
        sb[i] = bd[p + 2];
      }
      const intR = buildSmallIntegralUint32(sr, bw, bh);
      const intG = buildSmallIntegralUint32(sg, bw, bh);
      const intB = buildSmallIntegralUint32(sb, bw, bh);
      const radius = clamp(Math.round(Math.min(bw, bh) * 0.065), 4, 14);

      for (let y = 0; y < bh; y++) {
        const row = y * bw;
        for (let x = 0; x < bw; x++) {
          const mr = Math.max(48, querySmallMean(intR, bw, bh, x, y, radius));
          const mg = Math.max(48, querySmallMean(intG, bw, bh, x, y, radius));
          const mb = Math.max(48, querySmallMean(intB, bw, bh, x, y, radius));
          const mLum = Math.max(48, 0.299 * mr + 0.587 * mg + 0.114 * mb);
          refRGrid[row + x] = clamp(Math.round(mr * 0.65 + mLum * 0.35), 48, 255);
          refGGrid[row + x] = clamp(Math.round(mg * 0.65 + mLum * 0.35), 48, 255);
          refBGrid[row + x] = clamp(Math.round(mb * 0.65 + mLum * 0.35), 48, 255);
        }
      }
    }
  } finally {
    releaseCanvas(bgCanvas);
  }

  // Precomputed tone-mapping LUT (replaces Math.pow per channel per pixel!)
  const toneLut = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    const c = clamp(i / 255, 0, 1);
    if (c >= 0.91) {
      toneLut[i] = 255;
    } else {
      const scaled = clamp((c - 0.08) / (0.91 - 0.08), 0, 1);
      toneLut[i] = clamp(Math.round(Math.pow(scaled, 1.08) * 255), 0, 255);
    }
  }

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const sxStep = (bw - 1) / Math.max(1, w - 1);
  const syStep = (bh - 1) / Math.max(1, h - 1);

  // Pass 1: In-place illumination normalization + soft paper white snap
  for (let y = 0; y < h; y++) {
    const gy = y * syStep;
    const y0 = gy | 0;
    const y1 = y0 + 1 < bh ? y0 + 1 : y0;
    const fy = gy - y0;
    const r0 = y0 * bw;
    const r1 = y1 * bw;
    let p = y * w * 4;

    for (let x = 0; x < w; x++) {
      const gx = x * sxStep;
      const x0 = gx | 0;
      const x1 = x0 + 1 < bw ? x0 + 1 : x0;
      const fx = gx - x0;

      const rrTop = refRGrid[r0 + x0] + (refRGrid[r0 + x1] - refRGrid[r0 + x0]) * fx;
      const rrBot = refRGrid[r1 + x0] + (refRGrid[r1 + x1] - refRGrid[r1 + x0]) * fx;
      const refR = rrTop + (rrBot - rrTop) * fy;

      const ggTop = refGGrid[r0 + x0] + (refGGrid[r0 + x1] - refGGrid[r0 + x0]) * fx;
      const ggBot = refGGrid[r1 + x0] + (refGGrid[r1 + x1] - refGGrid[r1 + x0]) * fx;
      const refG = ggTop + (ggBot - ggTop) * fy;

      const bbTop = refBGrid[r0 + x0] + (refBGrid[r0 + x1] - refBGrid[r0 + x0]) * fx;
      const bbBot = refBGrid[r1 + x0] + (refBGrid[r1 + x1] - refBGrid[r1 + x0]) * fx;
      const refB = bbTop + (bbBot - bbTop) * fy;

      const tr = toneLut[clamp(((d[p] * 252) / refR) | 0, 0, 511)];
      const tg = toneLut[clamp(((d[p + 1] * 252) / refG) | 0, 0, 511)];
      const tb = toneLut[clamp(((d[p + 2] * 252) / refB) | 0, 0, 511)];

      const avg = (tr + tg + tb) * 0.333333;
      if (avg < 240) {
        d[p] = clamp((avg + (tr - avg) * 1.14 + 0.5) | 0, 0, 255);
        d[p + 1] = clamp((avg + (tg - avg) * 1.14 + 0.5) | 0, 0, 255);
        d[p + 2] = clamp((avg + (tb - avg) * 1.14 + 0.5) | 0, 0, 255);
      } else {
        d[p] = tr;
        d[p + 1] = tg;
        d[p + 2] = tb;
      }
      d[p + 3] = 255;
      p += 4;
    }
  }

  // Pass 2: Tiny 2-row rolling-buffer unsharp mask (~7 KB total instead of 25 MB!)
  if (w >= 3 && h >= 3) {
    const rowLen = w * 3;
    let prevRow = new Uint8Array(rowLen);
    let currRow = new Uint8Array(rowLen);
    const copyRow = (rowY: number, dst: Uint8Array) => {
      let sp = rowY * w * 4;
      let dp = 0;
      for (let x = 0; x < w; x++) {
        dst[dp] = d[sp];
        dst[dp + 1] = d[sp + 1];
        dst[dp + 2] = d[sp + 2];
        sp += 4;
        dp += 3;
      }
    };
    copyRow(0, prevRow);
    copyRow(1, currRow);

    const sharpAmt = 0.26;
    for (let y = 1; y < h - 1; y++) {
      const nextRowBase = (y + 1) * w * 4;
      let outP = (y * w + 1) * 4;
      for (let x = 1; x < w - 1; x++) {
        const c = x * 3;
        const np = nextRowBase + x * 4;
        for (let ch = 0; ch < 3; ch++) {
          const center = currRow[c + ch];
          const blur =
            (prevRow[c + ch] + d[np + ch] + currRow[c - 3 + ch] + currRow[c + 3 + ch]) * 0.25;
          d[outP + ch] = clamp((center + (center - blur) * sharpAmt + 0.5) | 0, 0, 255);
        }
        outP += 4;
      }
      const swap = prevRow;
      prevRow = currRow;
      currRow = swap;
      if (y + 1 < h - 1) {
        copyRow(y + 1, currRow);
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Single-allocation warp + in-place filter. Caller must call `releaseCanvas` on result.
 */
export function renderEnhancedScan(
  source: HTMLCanvasElement,
  corners: QuadCorners,
  mode: ScanFilterMode,
  maxDim = SCAN_COMPRESSION_PRESETS.document.maxDim
): HTMLCanvasElement {
  const warped = warpPerspectiveCanvas(source, corners, maxDim);
  return applyScanFilterInPlace(warped, mode);
}

/**
 * Resizes and compresses an uploaded image file for OCR/AI scanning:
 * - 'document': max 1280px longest edge at 0.8 JPEG quality
 * - 'dense': max 1600px longest edge at 0.82 JPEG quality (timetables & work rotas)
 */
export async function compressImageFileForScan(
  file: Blob,
  profile: ScanCompressionProfile = 'document',
  opts?: { maxPassthroughBytes?: number }
): Promise<{
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataBase64: string;
  previewUrl: string;
}> {
  const supported = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const { maxDim, jpegQuality } = SCAN_COMPRESSION_PRESETS[profile];
  const maxPassthroughBytes = opts?.maxPassthroughBytes ?? 1_200_000;

  const sourceDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('That file could not be opened as an image.'));
    el.src = sourceDataUrl;
  });

  const naturalW = img.naturalWidth || img.width || 1;
  const naturalH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH, 1));

  if (scale === 1 && supported.has(file.type) && file.size <= maxPassthroughBytes) {
    const commaIdx = sourceDataUrl.indexOf(',');
    return {
      mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
      dataBase64: commaIdx >= 0 ? sourceDataUrl.slice(commaIdx + 1) : sourceDataUrl,
      previewUrl: sourceDataUrl,
    };
  }

  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not prepare image for reading.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let outUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    if (outUrl.length > 4_800_000) {
      outUrl = canvas.toDataURL('image/jpeg', Math.max(0.68, jpegQuality - 0.1));
    }
    const commaIdx = outUrl.indexOf(',');
    return {
      mimeType: 'image/jpeg',
      dataBase64: commaIdx >= 0 ? outUrl.slice(commaIdx + 1) : outUrl,
      previewUrl: outUrl,
    };
  } finally {
    releaseCanvas(canvas);
  }
}
