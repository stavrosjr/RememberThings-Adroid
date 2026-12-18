import type {
  TimetableDayNumber,
  TimetableLesson,
  TimetableRotation,
  TimetableWeekCode,
  TimetableWeekStyle,
} from '../types';
import {
  detectPracticalKitCue,
  formatLessonTimeRange,
  formatRoomLabel,
  formatWeekdayWithDate,
  formatWeekLabel,
  getLessonIngredientsForDate,
  isCateringSubject,
  sortTimetableLessons,
  TIMETABLE_DAYS,
} from './timetableUtils';

export interface TimetableImageExportInput {
  childName: string;
  label?: string;
  schoolName?: string;
  rotation: TimetableRotation;
  weekStyle: TimetableWeekStyle;
  week: TimetableWeekCode;
  weekDatesISO: string[]; // [Mon..Fri]
  weekRangeLabel: string;
  todayISO: string;
  isHolidayWeek?: boolean;
  hideTeachers?: boolean;
  hideSchool?: boolean;
  includeBreaks?: boolean;
  lessons: TimetableLesson[];
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Single very long word — truncate cleanly
      let truncated = word;
      while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
        truncated = truncated.slice(0, -1);
      }
      lines.push(`${truncated}…`);
      current = '';
      if (lines.length >= maxLines) return lines;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) {
        // Fill remaining words into final line with ellipsis if needed
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let last = rest;
        if (ctx.measureText(last).width > maxWidth) {
          while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
            last = last.slice(0, -1);
          }
          last = `${last.trimEnd()}…`;
        }
        lines.push(last);
        return lines;
      }
    }
  }

  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function buildExportFileName(input: TimetableImageExportInput): string {
  const safeChild =
    input.childName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'timetable';
  const weekPart =
    input.rotation === 'two_week'
      ? `-${formatWeekLabel(input.week, input.weekStyle).toLowerCase().replace(/\s+/g, '-')}`
      : '';
  return `${safeChild}-timetable${weekPart}.png`;
}

/**
 * Renders a crisp 2× landscape PNG of the displayed 5-day timetable using native Canvas 2D
 * so kids and parents can save or print it offline without extra packages.
 */
export async function renderTimetablePngBlob(input: TimetableImageExportInput): Promise<{
  blob: Blob;
  filename: string;
}> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // proceed with fallback sans-serif
    }
  }

  const fontFamily = '"Outfit Variable", "Outfit", system-ui, -apple-system, sans-serif';
  const scale = 2;
  const width = 1400;
  const padX = 40;
  const padY = 36;
  const colGap = 14;
  const innerWidth = width - padX * 2;
  const colWidth = (innerWidth - colGap * 4) / 5;
  const cardPadX = 12;
  const cardPadY = 10;
  const cardGap = 8;
  const cardTextWidth = colWidth - cardPadX * 2;

  const filteredLessons = sortTimetableLessons(
    input.lessons.filter(
      (l) =>
        (input.rotation === 'single' ? true : l.week === input.week) &&
        (input.includeBreaks || (l.kind !== 'break' && l.kind !== 'registration'))
    )
  );

  const byDay = new Map<TimetableDayNumber, TimetableLesson[]>();
  for (const d of TIMETABLE_DAYS) byDay.set(d.day, []);
  for (const l of filteredLessons) byDay.get(l.day)?.push(l);

  // Measure pass using a scratch canvas
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Could not create image canvas.');
  }

  interface MeasuredCard {
    lesson: TimetableLesson;
    height: number;
    timeMeta: string;
    subjectLines: string[];
    detailLine: string;
    ingLines: string[];
    isMuted: boolean;
  }

  const measuredByDay = new Map<TimetableDayNumber, MeasuredCard[]>();
  let maxColumnBodyHeight = 200;

  for (const d of TIMETABLE_DAYS) {
    const colDateISO = input.weekDatesISO[d.day - 1] || input.todayISO;
    const dayLessons = byDay.get(d.day) ?? [];
    const cards: MeasuredCard[] = [];
    let bodyH = 0;

    for (const lsn of dayLessons) {
      const isMuted = lsn.kind === 'break' || lsn.kind === 'registration';
      const timeRange = formatLessonTimeRange(lsn);
      const timeMeta = [timeRange, lsn.period].filter(Boolean).join(' · ');
      const roomLabel = formatRoomLabel(lsn.room, true);
      const subjectText = roomLabel ? `${lsn.subject} · ${roomLabel}` : lsn.subject;

      mctx.font = `600 13px ${fontFamily}`;
      const subjectLines = wrapTextLines(mctx, subjectText, cardTextWidth, 3);

      const teacherText = !input.hideTeachers ? lsn.teacher : '';
      const kitCue = detectPracticalKitCue(lsn.subject, lsn.kind);
      const detailParts = [teacherText, kitCue ? kitCue.label : ''].filter(Boolean);
      const detailLine = detailParts.join(' · ');

      const resolvedIng = isCateringSubject(lsn.subject, lsn.kind)
        ? getLessonIngredientsForDate(lsn, colDateISO, input.todayISO)
        : null;
      const ingText = resolvedIng?.items.length ? resolvedIng.items.join(', ') : '';
      mctx.font = `400 11px ${fontFamily}`;
      const ingLines = ingText ? wrapTextLines(mctx, ingText, cardTextWidth - 16, 4) : [];

      let h = cardPadY * 2;
      if (timeMeta) h += 16;
      h += subjectLines.length * 17;
      if (detailLine) h += 16;
      if (ingLines.length > 0) h += 8 + 16 + ingLines.length * 14 + 8;

      cards.push({
        lesson: lsn,
        height: h,
        timeMeta,
        subjectLines,
        detailLine,
        ingLines,
        isMuted,
      });
      bodyH += h + cardGap;
    }

    if (dayLessons.length > 0) bodyH -= cardGap;
    else bodyH = 60;

    measuredByDay.set(d.day, cards);
    if (bodyH > maxColumnBodyHeight) maxColumnBodyHeight = bodyH;
  }

  const headerHeight = 82;
  const holidayBannerHeight = input.isHolidayWeek ? 40 : 0;
  const colHeaderHeight = 40;
  const footerHeight = 36;
  const height =
    padY +
    headerHeight +
    holidayBannerHeight +
    colHeaderHeight +
    12 +
    maxColumnBodyHeight +
    22 +
    footerHeight +
    padY;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not draw timetable image.');
  }
  ctx.scale(scale, scale);

  // Warm paper backdrop
  ctx.fillStyle = '#FDFBF5';
  ctx.fillRect(0, 0, width, height);

  // Outer card surface
  const outerX = padX;
  const outerY = padY;
  const outerW = innerWidth;
  const outerH = height - padY * 2 - footerHeight;
  drawRoundedRect(ctx, outerX, outerY, outerW, outerH, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#E6DFCC';
  ctx.stroke();

  // Header band
  ctx.fillStyle = '#203151';
  drawRoundedRect(ctx, outerX, outerY, outerW, headerHeight, 20);
  ctx.fill();
  // Square off bottom corners of header band
  ctx.fillRect(outerX, outerY + headerHeight - 20, outerW, 20);

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 26px ${fontFamily}`;
  ctx.fillText(`${input.childName}'s timetable`, outerX + 26, outerY + 18);

  const metaParts = [
    input.label?.trim() || '',
    !input.hideSchool ? input.schoolName?.trim() || '' : '',
    input.rotation === 'two_week'
      ? formatWeekLabel(input.week, input.weekStyle)
      : 'Weekly timetable',
    input.weekRangeLabel,
  ].filter(Boolean);

  ctx.fillStyle = '#D9E2F1';
  ctx.font = `500 13px ${fontFamily}`;
  ctx.fillText(metaParts.join(' · '), outerX + 26, outerY + 51);

  // Title on right side of header
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FFCB15';
  ctx.font = `700 15px ${fontFamily}`;
  ctx.fillText('RememberThings', outerX + outerW - 26, outerY + 33);
  ctx.textAlign = 'left';

  let cursorY = outerY + headerHeight;

  if (input.isHolidayWeek) {
    ctx.fillStyle = '#FEF3C7';
    ctx.fillRect(outerX + 1, cursorY, outerW - 2, holidayBannerHeight);
    ctx.fillStyle = '#92400E';
    ctx.font = `600 13px ${fontFamily}`;
    ctx.fillText(
      'School holiday week · Week rotation is paused until lessons resume.',
      outerX + 26,
      cursorY + 13
    );
    cursorY += holidayBannerHeight;
  }

  // 5 day columns
  const gridTop = cursorY;
  const gridBottom = outerY + outerH;
  const colInnerPad = 14;
  const gridColW = outerW / 5;

  for (let idx = 0; idx < TIMETABLE_DAYS.length; idx++) {
    const d = TIMETABLE_DAYS[idx];
    const colDateISO = input.weekDatesISO[d.day - 1] || '';
    const isToday = colDateISO === input.todayISO;
    const x = outerX + idx * gridColW;

    if (isToday) {
      ctx.fillStyle = '#FAF6E9';
      ctx.fillRect(x + 1, gridTop, gridColW - 2, gridBottom - gridTop - 16);
    }

    if (idx > 0) {
      ctx.strokeStyle = '#ECE6D6';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, gridTop);
      ctx.lineTo(x, gridBottom - 1);
      ctx.stroke();
    }

    // Column header
    ctx.fillStyle = isToday ? '#203151' : '#1C1917';
    ctx.font = `700 13px ${fontFamily}`;
    const label = colDateISO ? formatWeekdayWithDate(colDateISO) : d.full;
    ctx.fillText(label, x + colInnerPad, gridTop + 13);

    if (isToday) {
      const labelW = ctx.measureText(label).width;
      ctx.fillStyle = '#7C5D00';
      ctx.font = `700 10px ${fontFamily}`;
      ctx.fillText('TODAY', x + colInnerPad + labelW + 8, gridTop + 15);
    }

    ctx.strokeStyle = '#ECE6D6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, gridTop + colHeaderHeight);
    ctx.lineTo(x + gridColW, gridTop + colHeaderHeight);
    ctx.stroke();

    const cards = measuredByDay.get(d.day) ?? [];
    let y = gridTop + colHeaderHeight + 12;

    if (cards.length === 0) {
      ctx.fillStyle = '#A8A29E';
      ctx.font = `400 12px ${fontFamily}`;
      ctx.fillText('No lessons listed', x + colInnerPad, y + 12);
      continue;
    }

    const cardX = x + colInnerPad;
    const drawCardW = gridColW - colInnerPad * 2;

    for (const card of cards) {
      drawRoundedRect(ctx, cardX, y, drawCardW, card.height, 10);
      ctx.fillStyle = card.isMuted ? '#FAF7EE' : '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = card.isMuted ? '#ECE6D6' : '#DFD6C0';
      ctx.stroke();

      let innerY = y + cardPadY;
      if (card.timeMeta) {
        ctx.fillStyle = '#78716C';
        ctx.font = `500 11px ${fontFamily}`;
        ctx.fillText(card.timeMeta, cardX + cardPadX, innerY);
        innerY += 16;
      }

      ctx.fillStyle = card.isMuted ? '#57534E' : '#1C1917';
      ctx.font = `${card.isMuted ? 500 : 600} 13px ${fontFamily}`;
      for (const line of card.subjectLines) {
        ctx.fillText(line, cardX + cardPadX, innerY);
        innerY += 17;
      }

      if (card.detailLine) {
        ctx.fillStyle = '#78716C';
        ctx.font = `400 11px ${fontFamily}`;
        ctx.fillText(card.detailLine, cardX + cardPadX, innerY, drawCardW - cardPadX * 2);
        innerY += 16;
      }

      if (card.ingLines.length > 0) {
        const boxY = innerY + 4;
        const boxH = 16 + card.ingLines.length * 14 + 6;
        drawRoundedRect(ctx, cardX + cardPadX - 2, boxY, drawCardW - cardPadX * 2 + 4, boxH, 6);
        ctx.fillStyle = '#ECFDF5';
        ctx.fill();
        ctx.strokeStyle = '#A7F3D0';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#065F46';
        ctx.font = `600 10.5px ${fontFamily}`;
        ctx.fillText('Ingredients needed', cardX + cardPadX + 6, boxY + 5);

        ctx.fillStyle = '#44403C';
        ctx.font = `400 11px ${fontFamily}`;
        let iy = boxY + 19;
        for (const il of card.ingLines) {
          ctx.fillText(il, cardX + cardPadX + 6, iy);
          iy += 14;
        }
      }

      y += card.height + cardGap;
    }
  }

  // Subtle footer line
  ctx.fillStyle = '#A8A29E';
  ctx.font = `400 11.5px ${fontFamily}`;
  ctx.fillText('Read-only school timetable snapshot', outerX + 6, outerY + outerH + 14);
  ctx.textAlign = 'right';
  ctx.fillText(input.weekRangeLabel, outerX + outerW - 6, outerY + outerH + 14);
  ctx.textAlign = 'left';

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Could not encode PNG image.'));
    }, 'image/png');
  });

  return { blob, filename: buildExportFileName(input) };
}

/**
 * Generates and downloads a PNG image (or opens the mobile share sheet if file sharing is available).
 */
export async function exportTimetableAsImage(
  input: TimetableImageExportInput,
  preferShare = false
): Promise<'shared' | 'downloaded'> {
  const { blob, filename } = await renderTimetablePngBlob(input);

  if (preferShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      const canShareFiles =
        typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          title: `${input.childName}'s timetable`,
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall back to direct file download
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return 'downloaded';
}
