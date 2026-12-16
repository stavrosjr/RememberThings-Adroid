import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Crop,
  Eye,
  Loader2,
  Maximize2,
  RotateCw,
  Wand2,
} from 'lucide-react';
import {
  detectDocumentCorners,
  FULL_FRAME_CORNERS,
  renderEnhancedScan,
  SCAN_FILTER_OPTIONS,
  type QuadCorners,
  type ScanFilterMode,
} from '../utils/documentScan';
import {
  canvasToBlobUrl,
  canvasToCompressedJpegWithOcrAsync,
  getRecommendedScanMaxDim,
  isUsableCanvas,
  releaseCanvas,
} from '../utils/letterUtils';

interface DocumentEnhanceStepProps {
  sourceCanvas: HTMLCanvasElement;
  exportMaxDim?: number;
  initialCorners?: QuadCorners;
  initialFilter?: ScanFilterMode;
  hasSuccessfulScan?: boolean;
  onRotate: () => void;
  onBack: () => void;
  onSkip: () => void;
  onApply: (result: {
    imageDataUrl: string;
    ocrBase64: string;
    corners: QuadCorners;
    filter: ScanFilterMode;
    rescan: boolean;
  }) => void;
}

type DragTarget =
  | { kind: 'corner'; index: 0 | 1 | 2 | 3 }
  | {
      kind: 'edge';
      a: 0 | 1 | 2 | 3;
      b: 0 | 1 | 2 | 3;
      startX: number;
      startY: number;
      startCorners: QuadCorners;
    };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function revokeIfBlobUrl(url: string): void {
  if (url && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function DocumentEnhanceStep({
  sourceCanvas,
  exportMaxDim,
  initialCorners,
  initialFilter = 'clean-colour',
  hasSuccessfulScan = false,
  onRotate,
  onBack,
  onSkip,
  onApply,
}: DocumentEnhanceStepProps) {
  const [corners, setCorners] = useState<QuadCorners>(
    () => initialCorners || detectDocumentCorners(sourceCanvas)
  );
  const [filter, setFilter] = useState<ScanFilterMode>(initialFilter);
  const [mobilePane, setMobilePane] = useState<'crop' | 'preview'>('crop');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [sourceDisplayUrl, setSourceDisplayUrl] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const [enhanceError, setEnhanceError] = useState('');
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const applyTimerRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);
  const previewUrlRef = useRef<string>('');
  const sourceUrlRef = useRef<string>('');
  const mountedRef = useRef(true);
  const previewJobIdRef = useRef(0);

  // Track lg breakpoint so mobile doesn't compute hidden preview pane until opened
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Re-detect corners whenever sourceCanvas changes (e.g. rotated 90 deg)
  const prevCanvasRef = useRef<HTMLCanvasElement>(sourceCanvas);
  useEffect(() => {
    if (prevCanvasRef.current !== sourceCanvas) {
      prevCanvasRef.current = sourceCanvas;
      setCorners(detectDocumentCorners(sourceCanvas));
    }
  }, [sourceCanvas]);

  // Lightweight revocable Blob URL (max 640px) for the crop stage image
  useEffect(() => {
    let cancelled = false;
    if (!isUsableCanvas(sourceCanvas)) {
      setSourceDisplayUrl('');
      return;
    }
    void canvasToBlobUrl(sourceCanvas, 640, 0.76).then((url) => {
      if (cancelled || !mountedRef.current) {
        revokeIfBlobUrl(url);
        return;
      }
      revokeIfBlobUrl(sourceUrlRef.current);
      sourceUrlRef.current = url;
      setSourceDisplayUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [sourceCanvas]);

  // Cleanup Blob URLs, timers & loupe canvas on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewJobIdRef.current += 1;
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      if (applyTimerRef.current !== null) {
        window.clearTimeout(applyTimerRef.current);
        applyTimerRef.current = null;
      }
      if (dragRafRef.current !== null) {
        window.cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      revokeIfBlobUrl(sourceUrlRef.current);
      sourceUrlRef.current = '';
      revokeIfBlobUrl(previewUrlRef.current);
      previewUrlRef.current = '';
      releaseCanvas(loupeCanvasRef.current);
    };
  }, []);

  const previewVisible = isDesktop || mobilePane === 'preview';

  // Render small enhanced preview only when visible & after dragging settles
  const schedulePreview = useCallback(
    (nextCorners: QuadCorners, nextFilter: ScanFilterMode) => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      if (!isUsableCanvas(sourceCanvas)) {
        setRenderingPreview(false);
        return;
      }
      const jobId = ++previewJobIdRef.current;
      setRenderingPreview(true);
      previewTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current || jobId !== previewJobIdRef.current || !isUsableCanvas(sourceCanvas)) {
          return;
        }
        let enhanced: HTMLCanvasElement | null = null;
        try {
          enhanced = renderEnhancedScan(sourceCanvas, nextCorners, nextFilter, 440);
          void canvasToBlobUrl(enhanced, 440, 0.78)
            .then((url) => {
              if (!mountedRef.current || jobId !== previewJobIdRef.current) {
                revokeIfBlobUrl(url);
                return;
              }
              revokeIfBlobUrl(previewUrlRef.current);
              previewUrlRef.current = url;
              setPreviewUrl(url);
            })
            .finally(() => {
              releaseCanvas(enhanced);
              if (mountedRef.current && jobId === previewJobIdRef.current) {
                setRenderingPreview(false);
              }
            });
        } catch {
          releaseCanvas(enhanced);
          if (mountedRef.current && jobId === previewJobIdRef.current) {
            setRenderingPreview(false);
          }
        }
      }, 120);
    },
    [sourceCanvas]
  );

  useEffect(() => {
    if (previewVisible && !dragTarget) {
      schedulePreview(corners, filter);
    }
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
    };
  }, [previewVisible, corners, filter, dragTarget, schedulePreview]);

  // Update magnified corner loupe while dragging a corner
  useEffect(() => {
    if (!dragTarget || dragTarget.kind !== 'corner' || !loupeCanvasRef.current) return;
    if (!isUsableCanvas(sourceCanvas)) return;
    const pt = corners[dragTarget.index];
    const lCanvas = loupeCanvasRef.current;
    const ctx = lCanvas.getContext('2d');
    if (!ctx) return;

    const size = lCanvas.width;
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const cx = pt.x * sw;
    const cy = pt.y * sh;
    const sampleRadius = Math.max(40, Math.min(sw, sh) * 0.08);

    ctx.fillStyle = '#0D1422';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      sourceCanvas,
      cx - sampleRadius,
      cy - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      size,
      size
    );

    ctx.strokeStyle = '#FFCB15';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();

    ctx.fillStyle = '#203151';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }, [dragTarget, corners, sourceCanvas]);

  const clientToNorm = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - rect.left) / rect.width, 0.005, 0.995),
      y: clamp((clientY - rect.top) / rect.height, 0.005, 0.995),
    };
  };

  const applyPointerPosition = (clientX: number, clientY: number) => {
    if (!dragTarget) return;
    const pt = clientToNorm(clientX, clientY);

    if (dragTarget.kind === 'corner') {
      const idx = dragTarget.index;
      setCorners((prev) => {
        const next = [...prev] as QuadCorners;
        const margin = 0.08;
        let nx = pt.x;
        let ny = pt.y;
        if (idx === 0) {
          nx = Math.min(nx, prev[1].x - margin, prev[2].x - margin * 0.5);
          ny = Math.min(ny, prev[3].y - margin, prev[2].y - margin * 0.5);
        } else if (idx === 1) {
          nx = Math.max(nx, prev[0].x + margin, prev[3].x + margin * 0.5);
          ny = Math.min(ny, prev[2].y - margin, prev[3].y - margin * 0.5);
        } else if (idx === 2) {
          nx = Math.max(nx, prev[3].x + margin, prev[0].x + margin * 0.5);
          ny = Math.max(ny, prev[1].y + margin, prev[0].y + margin * 0.5);
        } else {
          nx = Math.min(nx, prev[2].x - margin, prev[1].x - margin * 0.5);
          ny = Math.max(ny, prev[0].y + margin, prev[1].y + margin * 0.5);
        }
        next[idx] = { x: clamp(nx, 0.005, 0.995), y: clamp(ny, 0.005, 0.995) };
        return next;
      });
    } else {
      const dx = pt.x - dragTarget.startX;
      const dy = pt.y - dragTarget.startY;
      const sc = dragTarget.startCorners;
      const next: QuadCorners = [
        { ...sc[0] },
        { ...sc[1] },
        { ...sc[2] },
        { ...sc[3] },
      ];
      next[dragTarget.a] = {
        x: clamp(sc[dragTarget.a].x + dx, 0.005, 0.995),
        y: clamp(sc[dragTarget.a].y + dy, 0.005, 0.995),
      };
      next[dragTarget.b] = {
        x: clamp(sc[dragTarget.b].x + dx, 0.005, 0.995),
        y: clamp(sc[dragTarget.b].y + dy, 0.005, 0.995),
      };
      const minW = Math.min(next[1].x - next[0].x, next[2].x - next[3].x);
      const minH = Math.min(next[3].y - next[0].y, next[2].y - next[1].y);
      if (minW >= 0.12 && minH >= 0.12) {
        setCorners(next);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragTarget) return;
    e.preventDefault();
    pendingPointerRef.current = { x: e.clientX, y: e.clientY };
    if (dragRafRef.current !== null) return;
    dragRafRef.current = window.requestAnimationFrame(() => {
      dragRafRef.current = null;
      const pos = pendingPointerRef.current;
      if (!pos || !mountedRef.current) return;
      applyPointerPosition(pos.x, pos.y);
    });
  };

  const handlePointerUp = () => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
      if (pendingPointerRef.current && dragTarget && mountedRef.current) {
        applyPointerPosition(pendingPointerRef.current.x, pendingPointerRef.current.y);
      }
    }
    pendingPointerRef.current = null;
    if (dragTarget) {
      setDragTarget(null);
    }
  };

  const safeCapturePointer = (pointerId: number) => {
    try {
      stageRef.current?.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture errors on older mobile WebViews
    }
  };

  const handleApply = (shouldRescan: boolean) => {
    if (!isUsableCanvas(sourceCanvas)) {
      setEnhanceError('Photo was cleared from memory. Please tap Back and capture it again.');
      return;
    }
    setApplying(true);
    setEnhanceError('');
    previewJobIdRef.current += 1;
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }

    const targetMaxDim = exportMaxDim ?? getRecommendedScanMaxDim();
    if (applyTimerRef.current !== null) {
      window.clearTimeout(applyTimerRef.current);
    }
    // Yield a frame so the spinner paints before single-pass canvas warp + async encode
    applyTimerRef.current = window.setTimeout(() => {
      applyTimerRef.current = null;
      void (async () => {
        let enhanced: HTMLCanvasElement | null = null;
        try {
          if (!mountedRef.current || !isUsableCanvas(sourceCanvas)) return;
          enhanced = renderEnhancedScan(sourceCanvas, corners, filter, targetMaxDim);
          const { imageDataUrl, ocrBase64 } = await canvasToCompressedJpegWithOcrAsync(enhanced);
          releaseCanvas(enhanced);
          enhanced = null;

          if (!mountedRef.current) return;
          onApply({
            imageDataUrl,
            ocrBase64,
            corners,
            filter,
            rescan: shouldRescan,
          });
        } catch (err) {
          if (mountedRef.current) {
            setEnhanceError(
              err instanceof Error
                ? `${err.message} Tap "Use original" to save the unedited photo instead.`
                : 'Device ran low on memory while enhancing. Tap "Use original" to continue.'
            );
          }
        } finally {
          releaseCanvas(enhanced);
          if (mountedRef.current) {
            setApplying(false);
          }
        }
      })();
    }, 24);
  };

  const activeFilterMeta =
    SCAN_FILTER_OPTIONS.find((f) => f.id === filter) || SCAN_FILTER_OPTIONS[0];

  const polyPts = corners
    .map((c) => `${(c.x * 100).toFixed(2)},${(c.y * 100).toFixed(2)}`)
    .join(' ');
  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${(corners[0].x * 100).toFixed(2)} ${(corners[0].y * 100).toFixed(2)} L ${(corners[1].x * 100).toFixed(2)} ${(corners[1].y * 100).toFixed(2)} L ${(corners[2].x * 100).toFixed(2)} ${(corners[2].y * 100).toFixed(2)} L ${(corners[3].x * 100).toFixed(2)} ${(corners[3].y * 100).toFixed(2)} Z`;

  const edges: Array<{ a: 0 | 1 | 2 | 3; b: 0 | 1 | 2 | 3; label: string }> = [
    { a: 0, b: 1, label: 'Top edge' },
    { a: 1, b: 2, label: 'Right edge' },
    { a: 2, b: 3, label: 'Bottom edge' },
    { a: 3, b: 0, label: 'Left edge' },
  ];

  const loupeRight =
    dragTarget?.kind === 'corner' ? corners[dragTarget.index].x < 0.5 : true;

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Top toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-stone-900 dark:text-stone-100">
            Straighten &amp; enhance scan
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            Drag the four corners onto the paper edges for a crisp, flattened document look.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCorners(detectDocumentCorners(sourceCanvas))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5 text-gold-600 dark:text-gold-400" />
            Auto corners
          </button>
          <button
            type="button"
            onClick={onRotate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Rotate 90°
          </button>
          <button
            type="button"
            onClick={() =>
              setCorners(FULL_FRAME_CORNERS.map((p) => ({ ...p })) as QuadCorners)
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium text-stone-700 dark:text-stone-200 bg-white dark:bg-[#1C2A45] border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Full frame
          </button>
        </div>
      </div>

      {enhanceError && (
        <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl px-3.5 py-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{enhanceError}</span>
        </div>
      )}

      {/* Mobile Crop | Preview segmented switcher */}
      <div className="flex lg:hidden p-0.5 bg-[#ECE6D6] dark:bg-[#1C2A45] border border-[#E6DFCC] dark:border-[#283A5C] rounded-xl text-xs">
        <button
          type="button"
          onClick={() => setMobilePane('crop')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-medium transition-colors ${
            mobilePane === 'crop'
              ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
              : 'text-stone-600 dark:text-stone-400'
          }`}
        >
          <Crop className="w-3.5 h-3.5" />
          Adjust corners
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('preview')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-medium transition-colors ${
            mobilePane === 'preview'
              ? 'bg-white dark:bg-[#152036] text-stone-950 dark:text-stone-50 shadow-xs'
              : 'text-stone-600 dark:text-stone-400'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          Scan preview
        </button>
      </div>

      {/* Main split workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Left: Draggable 4-corner stage tightly locked to the rendered photo box */}
        <div
          className={`${
            mobilePane === 'crop' ? 'flex' : 'hidden lg:flex'
          } flex-col items-center justify-center bg-stone-950/95 rounded-2xl p-4 sm:p-5 min-h-[280px] sm:min-h-[360px] relative select-none overscroll-contain`}
        >
          {sourceDisplayUrl ? (
            <div
              ref={stageRef}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative inline-block max-w-full leading-none touch-none select-none"
            >
              <img
                src={sourceDisplayUrl}
                alt="Captured letter to straighten"
                draggable={false}
                className="block max-h-[50vh] max-w-full w-auto h-auto rounded-lg pointer-events-none select-none"
              />

              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none rounded-lg"
              >
                <path d={maskPath} fill="rgba(12, 10, 9, 0.56)" fillRule="evenodd" />
                <polygon
                  points={polyPts}
                  fill="none"
                  stroke="#FFCB15"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              {edges.map(({ a, b, label }) => {
                const mx = ((corners[a].x + corners[b].x) / 2) * 100;
                const my = ((corners[a].y + corners[b].y) / 2) * 100;
                return (
                  <button
                    key={label}
                    type="button"
                    aria-label={`Drag ${label}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      safeCapturePointer(e.pointerId);
                      const start = clientToNorm(e.clientX, e.clientY);
                      setDragTarget({
                        kind: 'edge',
                        a,
                        b,
                        startX: start.x,
                        startY: start.y,
                        startCorners: corners.map((c) => ({ ...c })) as QuadCorners,
                      });
                    }}
                    style={{ left: `${mx}%`, top: `${my}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center cursor-move touch-none focus:outline-none"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-gold-400/90 border border-brand-900 shadow-sm" />
                  </button>
                );
              })}

              {corners.map((c, idx) => {
                const cornerIdx = idx as 0 | 1 | 2 | 3;
                const isDragging =
                  dragTarget?.kind === 'corner' && dragTarget.index === cornerIdx;
                const cornerNames = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
                return (
                  <button
                    key={cornerNames[idx]}
                    type="button"
                    aria-label={`${cornerNames[idx]} page corner`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      safeCapturePointer(e.pointerId);
                      setDragTarget({ kind: 'corner', index: cornerIdx });
                    }}
                    style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-gold-400 rounded-full"
                  >
                    <span
                      className={`w-5 h-5 rounded-full border-2 border-white shadow-md transition-transform ${
                        isDragging
                          ? 'bg-gold-400 scale-125'
                          : 'bg-brand-700 hover:scale-110'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="w-full h-56 flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-gold-400" />
            </div>
          )}

          {dragTarget?.kind === 'corner' && (
            <div
              className={`pointer-events-none absolute top-3 ${
                loupeRight ? 'right-3' : 'left-3'
              } w-24 h-24 rounded-full overflow-hidden border-2 border-gold-400 shadow-2xl bg-stone-950`}
            >
              <canvas ref={loupeCanvasRef} width={96} height={96} className="w-full h-full" />
            </div>
          )}
        </div>

        {/* Right: Enhanced scan preview (lazy on mobile until preview tab opened) */}
        <div
          className={`${
            mobilePane === 'preview' ? 'flex' : 'hidden lg:flex'
          } flex-col items-center justify-center bg-[#F4EFE0] dark:bg-[#0D1422] border border-[#E6DFCC] dark:border-[#283A5C] rounded-2xl p-3 sm:p-4 min-h-[280px] sm:min-h-[360px] relative`}
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Enhanced document scan preview"
              className={`max-h-[50vh] w-auto object-contain rounded-lg shadow-md bg-white transition-opacity ${
                renderingPreview ? 'opacity-65' : 'opacity-100'
              }`}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-stone-500 dark:text-stone-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-brand-700 dark:text-gold-400" />
              <span>Building scan preview...</span>
            </div>
          )}
          <span className="mt-2.5 text-[11px] text-stone-500 dark:text-stone-400">
            {renderingPreview ? 'Updating preview...' : `Preview · ${activeFilterMeta.label}`}
          </span>
        </div>
      </div>

      {/* Filter selector */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
            Scan look
          </span>
          <span className="text-[11px] text-stone-500 dark:text-stone-400">
            {activeFilterMeta.hint}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {SCAN_FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`px-3 py-2.5 min-h-[42px] text-xs font-medium rounded-xl border transition-colors text-center ${
                  active
                    ? 'bg-brand-700 dark:bg-gold-500 text-white dark:text-stone-950 border-brand-700 dark:border-gold-500 font-semibold'
                    : 'bg-white dark:bg-[#111A2B] border-[#DAD1BA] dark:border-[#33486E] text-stone-700 dark:text-stone-200 hover:bg-[#F4EFE0] dark:hover:bg-[#1C2A45]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Action footer */}
      <div className="pt-3 border-t border-[#ECE6D6] dark:border-[#223250] flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={onBack}
          disabled={applying}
          className="px-4 py-2.5 min-h-[42px] text-sm font-medium text-stone-700 dark:text-stone-200 border border-[#DAD1BA] dark:border-[#33486E] hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors disabled:opacity-50"
        >
          Back
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSkip}
            disabled={applying}
            className="px-3.5 py-2.5 min-h-[42px] text-xs sm:text-sm font-medium text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white hover:bg-[#F4EFE0] dark:hover:bg-[#223250] rounded-xl transition-colors disabled:opacity-50"
          >
            Use original
          </button>
          {hasSuccessfulScan && (
            <button
              type="button"
              onClick={() => handleApply(true)}
              disabled={applying}
              className="px-3.5 py-2.5 min-h-[42px] text-xs sm:text-sm font-medium text-brand-800 dark:text-gold-300 bg-gold-100/90 dark:bg-gold-400/15 hover:bg-gold-200/80 dark:hover:bg-gold-400/25 border border-gold-300/80 dark:border-gold-400/30 rounded-xl transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              Apply &amp; re-read
            </button>
          )}
          <button
            type="button"
            onClick={() => handleApply(!hasSuccessfulScan)}
            disabled={applying}
            className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-medium text-white bg-brand-700 hover:bg-brand-800 dark:bg-brand-600 dark:hover:bg-brand-500 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
          >
            {applying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Enhancing...
              </>
            ) : (
              <>
                <Check className="w-4 h-4" />
                {hasSuccessfulScan ? 'Apply changes' : 'Apply & scan details'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
