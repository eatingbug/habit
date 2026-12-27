import { TUNING } from '@/config/tuning';
import type { Habit, HabitEntry } from '@/models';

/**
 * Total milestones — SPEC §4.8 (#196). What a habit has piled up since it began, and the
 * next round number ahead of it. Unlike a streak, a total never falls on a missed day.
 *
 * Derived from the rows and never stored, and worth no XP: it shows growth, it is not a
 * second currency.
 */
export interface HabitTotal {
  /** The summed amount on a count habit; the days with activity on a yes/no habit. */
  total: number;
  /** Days with at least one activity row. */
  days: number;
}

export function habitTotal(habit: Habit, entries: HabitEntry[]): HabitTotal {
  const activity = entries.filter((entry) => entry.actual > 0 && entry.skipReason == null);
  const days = new Set(activity.map((entry) => entry.date)).size;
  if (habit.kind === 'binary') return { total: days, days };

  // Amounts may be decimal (1.1km), and summing them drifts off the milestone itself.
  const sum = activity.reduce((total, entry) => total + entry.actual, 0);
  return { total: Number(sum.toFixed(2)), days };
}

/** The largest 1, 2 or 5 × 10ⁿ that is at most `floorsPerStep` floors. */
function stepOf(floor: number): number {
  const most = floor * TUNING.totalMilestone.floorsPerStep;
  const power = 10 ** (String(Math.floor(most)).length - 1);
  return ([5, 2, 1].find((digit) => digit * power <= most) ?? 1) * power;
}

/** The first milestone strictly above `total`. */
export function nextTotalMilestone(total: number, floor: number): number {
  const step = stepOf(floor);
  const early = TUNING.totalMilestone.earlyPercents.map((percent) => (step * percent) / 100);
  return early.find((mark) => mark > total) ?? (Math.floor(total / step) + 1) * step;
}

/** The highest milestone in `(before, after]`, or `undefined` when none was reached. */
export function reachedTotalMilestone(
  before: number,
  after: number,
  floor: number,
): number | undefined {
  let reached: number | undefined;
  for (let mark = nextTotalMilestone(before, floor); mark <= after; mark = nextTotalMilestone(mark, floor)) {
    reached = mark;
  }
  return reached;
}
