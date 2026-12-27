import type { Habit, HabitEntry } from '@/models';

import { isComebackDay } from './comeback';
import { addDays } from './dates';

const TODAY = '2026-03-20';
const habit = { id: 'h1' } as Habit;

function row(daysAgo: number, actual = 5): HabitEntry {
  const date = addDays(TODAY, -daysAgo);
  return { id: date, habitId: 'h1', date, timestamp: `${date}T09:00:00.000Z`, actual, skipReason: actual === 0 ? 'cue' : undefined };
}

const on = (...habits: HabitEntry[][]) => isComebackDay(habits.map((entries) => ({ habit, entries })), TODAY);

describe('isComebackDay', () => {
  it('needs three blank days on every habit', () => {
    expect(on([row(4)], [row(9)])).toBe(true);
    expect(on([row(3)], [row(9)])).toBe(false);
    expect(on([row(9)], [row(1)])).toBe(false);
  });

  it('is not one when a reason was recorded in those days', () => {
    expect(on([row(9), row(2, 0)])).toBe(false);
  });

  it('stays one after the first record today', () => {
    expect(on([row(9), row(0)])).toBe(true);
  });

  it('needs activity to come back to', () => {
    expect(on([], [])).toBe(false);
    expect(on([row(0)])).toBe(false);
    expect(on([row(9, 0)])).toBe(false);
  });
});
