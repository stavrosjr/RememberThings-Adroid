import type { EventCategory, ExpandedEventOccurrence } from '../types';
import { addDaysISO, isWeekendISO } from './dateUtils';

export interface MonthGridCell {
  iso: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

export interface HolidayBarSegment {
  id: string;
  occ: ExpandedEventOccurrence;
  startCol: number; // 0 (Mon) .. 6 (Sun)
  endCol: number;   // 0 (Mon) .. 6 (Sun)
  spanCols: number; // 1 .. 7
  firstVisibleISO: string;
  continuesLeft: boolean;
  continuesRight: boolean;
  lane: number;
}

export interface WeekHolidayLayout {
  segments: HolidayBarSegment[];
  laneCount: number;
  hiddenOverflowCount: number;
  coveredKeysByDay: Map<string, Set<string>>;
}

const HOLIDAY_BAR_CATEGORIES = new Set<EventCategory>([
  'school_holiday',
  'inset',
  'bank_holiday',
]);

export function isMultiDayHolidayOccurrence(occ: ExpandedEventOccurrence): boolean {
  return HOLIDAY_BAR_CATEGORIES.has(occ.event.category) && occ.startDate < occ.endDate;
}

function isOccurrenceVisibleOnDay(occ: ExpandedEventOccurrence, dayISO: string): boolean {
  if (dayISO < occ.startDate || dayISO > occ.endDate) return false;
  if (occ.event.category === 'school_holiday' && occ.startDate < occ.endDate && isWeekendISO(dayISO)) {
    return false;
  }
  return true;
}

function hasEarlierVisibleDay(occ: ExpandedEventOccurrence, dayISO: string): boolean {
  if (dayISO <= occ.startDate) return false;
  if (occ.event.category !== 'school_holiday') return true;
  // Walk back at most 3 days to check past a Saturday/Sunday gap
  for (let step = 1; step <= 3; step++) {
    const prev = addDaysISO(dayISO, -step);
    if (prev < occ.startDate) return false;
    if (!isWeekendISO(prev)) return true;
  }
  return true;
}

function hasLaterVisibleDay(occ: ExpandedEventOccurrence, dayISO: string): boolean {
  if (dayISO >= occ.endDate) return false;
  if (occ.event.category !== 'school_holiday') return true;
  for (let step = 1; step <= 3; step++) {
    const next = addDaysISO(dayISO, step);
    if (next > occ.endDate) return false;
    if (!isWeekendISO(next)) return true;
  }
  return true;
}

/**
 * Splits multi-day holiday occurrences for a single Mon–Sun week row into
 * contiguous horizontal bar segments packed into non-overlapping lanes.
 * School holidays skip weekends so Mon–Fri renders as a single crisp bar.
 */
export function buildWeekHolidayLayout(
  weekCells: MonthGridCell[],
  multiDayHolidays: ExpandedEventOccurrence[],
  maxVisibleLanes = 3
): WeekHolidayLayout {
  const coveredKeysByDay = new Map<string, Set<string>>();
  if (weekCells.length === 0 || multiDayHolidays.length === 0) {
    return { segments: [], laneCount: 0, hiddenOverflowCount: 0, coveredKeysByDay };
  }

  const weekStart = weekCells[0].iso;
  const weekEnd = weekCells[weekCells.length - 1].iso;

  const rawSegments: Array<Omit<HolidayBarSegment, 'lane'>> = [];

  for (const occ of multiDayHolidays) {
    if (occ.endDate < weekStart || occ.startDate > weekEnd) continue;

    let runStart: number | null = null;
    for (let col = 0; col < weekCells.length; col++) {
      const visible = isOccurrenceVisibleOnDay(occ, weekCells[col].iso);
      if (visible && runStart === null) {
        runStart = col;
      } else if (!visible && runStart !== null) {
        const endCol = col - 1;
        rawSegments.push({
          id: `${occ.occurrenceKey}_${weekCells[runStart].iso}`,
          occ,
          startCol: runStart,
          endCol,
          spanCols: endCol - runStart + 1,
          firstVisibleISO: weekCells[runStart].iso,
          continuesLeft: hasEarlierVisibleDay(occ, weekCells[runStart].iso),
          continuesRight: hasLaterVisibleDay(occ, weekCells[endCol].iso),
        });
        runStart = null;
      }
    }
    if (runStart !== null) {
      const endCol = weekCells.length - 1;
      rawSegments.push({
        id: `${occ.occurrenceKey}_${weekCells[runStart].iso}`,
        occ,
        startCol: runStart,
        endCol,
        spanCols: endCol - runStart + 1,
        firstVisibleISO: weekCells[runStart].iso,
        continuesLeft: hasEarlierVisibleDay(occ, weekCells[runStart].iso),
        continuesRight: hasLaterVisibleDay(occ, weekCells[endCol].iso),
      });
    }
  }

  // Deterministic ordering keeps stacked multi-week holidays in stable lanes across rows
  rawSegments.sort((a, b) => {
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    if (a.occ.startDate !== b.occ.startDate) return a.occ.startDate.localeCompare(b.occ.startDate);
    if (b.spanCols !== a.spanCols) return b.spanCols - a.spanCols;
    if (a.occ.endDate !== b.occ.endDate) return b.occ.endDate.localeCompare(a.occ.endDate);
    return a.occ.event.title.localeCompare(b.occ.event.title);
  });

  const laneEndCols: number[] = [];
  const visibleSegments: HolidayBarSegment[] = [];
  let hiddenOverflowCount = 0;

  for (const seg of rawSegments) {
    let assignedLane = -1;
    for (let l = 0; l < laneEndCols.length; l++) {
      if (seg.startCol > laneEndCols[l]) {
        assignedLane = l;
        laneEndCols[l] = seg.endCol;
        break;
      }
    }
    if (assignedLane === -1) {
      assignedLane = laneEndCols.length;
      laneEndCols.push(seg.endCol);
    }

    if (assignedLane < maxVisibleLanes) {
      visibleSegments.push({ ...seg, lane: assignedLane });
      for (let col = seg.startCol; col <= seg.endCol; col++) {
        const iso = weekCells[col].iso;
        let set = coveredKeysByDay.get(iso);
        if (!set) {
          set = new Set<string>();
          coveredKeysByDay.set(iso, set);
        }
        set.add(seg.occ.occurrenceKey);
      }
    } else {
      hiddenOverflowCount++;
    }
  }

  return {
    segments: visibleSegments,
    laneCount: Math.min(laneEndCols.length, maxVisibleLanes),
    hiddenOverflowCount,
    coveredKeysByDay,
  };
}
