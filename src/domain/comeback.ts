import { TUNING } from '@/config/tuning';

import { addDays, compareDates } from './dates';
import type { HabitWithEntries } from './score';

/**
 * Is today a comeback (SPEC §4.10)? No habit holds a row on the `blankDays` days before
 * today, and some habit has activity before them. A row today does not end it: the day
 * stays a comeback once the first record is in.
 */
export function isComebackDay(habits: HabitWithEntries[], today: string): boolean {
  const since = addDays(today, -TUNING.comeback.blankDays);
  const entries = habits.flatMap((habit) => habit.entries);
  return (
    entries.some(({ date, actual }) => actual > 0 && compareDates(date, since) < 0) &&
    !entries.some(({ date }) => compareDates(date, since) >= 0 && compareDates(date, today) < 0)
  );
}
