import { TUNING } from '@/config/tuning';
import type { Habit, HabitEntry, SkipReason } from '@/models';

import { dayStates } from './classify';
import { addDays, compareDates, windowEndingAt } from './dates';
import type { HabitWithEntries } from './score';
import { atRiskToday, consecutiveMissCount } from './streak';

/**
 * The adjustment Today offers on its own (SPEC §4.9, ADR-0013). An offer, not a
 * diagnosis: `missed` still names no component (ADR-0002).
 */
export type Adjustment = {
  habit: Habit;
  /** Consecutive misses through yesterday. */
  misses: number;
} & (
  | { kind: 'shrink'; floor: number }
  /** `forgot`: 깜빡함 is why the reminder is offered, not just that nothing can shrink. */
  | { kind: 'reminder'; forgot: boolean }
);

/** One committed reflection session, on the user's local day. */
export interface Answered {
  habitId: string;
  date: string;
}

/** Is 깜빡함 the most frequent reason, and frequent enough for diagnosis rule 5? */
function forgetsOften(habit: Habit, entries: HabitEntry[], today: string): boolean {
  const days = windowEndingAt(today, TUNING.windows.skipReason);
  const skips = dayStates(habit, entries, days[0], today, today).filter(({ state }) => state === 'skip');
  const count = (reason: SkipReason) => skips.filter((day) => day.skipReason === reason).length;
  const forgot = count('cue');
  return (
    forgot >= TUNING.diagnosis.cueSkipThreshold &&
    forgot >= Math.max(count('floor'), count('identity'))
  );
}

/** The floor to offer in place of a habit's own, or `null` when there is nothing to shrink. */
export function smallerFloor(habit: Habit): number | null {
  return habit.kind === 'count' && habit.floor > 1
    ? Math.max(1, Math.round(habit.floor / TUNING.adjustment.floorDivisor))
    : null;
}

/** Was the habit answered within `quietDays`? */
export function isQuiet(habitId: string, answered: Answered[], today: string): boolean {
  const since = addDays(today, -TUNING.adjustment.quietDays);
  return answered.some((answer) => answer.habitId === habitId && compareDates(answer.date, since) > 0);
}

/** What to offer for one habit, or `null`. `canRemind`: this browser can turn a reminder on. */
export function adjustmentFor(
  habit: Habit,
  entries: HabitEntry[],
  today: string,
  canRemind: boolean,
): Adjustment | null {
  if (habit.lifecycle !== 'forming') return null;
  // Yesterday was a miss, today is in scope, and nothing is recorded today yet.
  if (!atRiskToday(entries, habit, today) || entries.some((entry) => entry.date === today)) return null;
  const misses = consecutiveMissCount(entries, habit, today);
  if (misses < TUNING.statusLight.interventionConsecMiss) return null;

  const offerReminder = canRemind && habit.reminder == null;
  const forgot = forgetsOften(habit, entries, today);
  if (offerReminder && forgot) return { habit, misses, kind: 'reminder', forgot };
  const floor = smallerFloor(habit);
  if (floor != null) return { habit, misses, kind: 'shrink', floor };
  return offerReminder ? { habit, misses, kind: 'reminder', forgot } : null;
}

/**
 * The one adjustment to show, first in card order. None on a day that already holds an
 * answer, and none for a habit answered within `quietDays`.
 */
export function nextAdjustment(
  habits: HabitWithEntries[],
  answered: Answered[],
  today: string,
  canRemind: boolean,
): Adjustment | null {
  if (answered.some(({ date }) => date === today)) return null;
  for (const { habit, entries } of habits) {
    if (isQuiet(habit.id, answered, today)) continue;
    const adjustment = adjustmentFor(habit, entries, today, canRemind);
    if (adjustment != null) return adjustment;
  }
  return null;
}
