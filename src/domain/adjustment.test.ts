import type { Habit, HabitEntry, SkipReason } from '@/models';

import { adjustmentFor, nextAdjustment, raiseFor } from './adjustment';
import { addDays } from './dates';

const TODAY = '2026-03-20';

const HABIT: Habit = {
  id: 'h1',
  name: '독서',
  statId: 'intelligence',
  kind: 'count',
  floor: 10,
  floorUnit: '쪽',
  lifecycle: 'forming',
  createdAt: '2026-03-01T00:00:00.000Z',
};
const YES_NO: Habit = { ...HABIT, kind: 'binary', floor: 1, floorUnit: '' };
const REMINDER = { time: '21:00', timeZone: 'Asia/Seoul' };

function row(daysAgo: number, actual: number, skipReason?: SkipReason): HabitEntry {
  const date = addDays(TODAY, -daysAgo);
  return { id: `${date}-${actual}`, habitId: 'h1', date, timestamp: `${date}T09:00:00.000Z`, actual, skipReason };
}

/** Met three days ago, then blank for two days. */
const TWO_BLANK = [row(3, 10)];

describe('adjustmentFor', () => {
  it('waits for the second miss in a row', () => {
    expect(adjustmentFor(HABIT, [row(2, 10)], TODAY, true)).toBeNull();
    expect(adjustmentFor(HABIT, TWO_BLANK, TODAY, true)).toMatchObject({ kind: 'shrink', misses: 2 });
  });

  it.each([
    [2, 1],
    [3, 1],
    [5, 2],
    [10, 3],
    [20, 7],
    [100, 33],
  ])('shrinks a floor of %d to %d', (floor, smaller) => {
    const habit = { ...HABIT, floor };
    expect(adjustmentFor(habit, [row(3, floor)], TODAY, true)).toMatchObject({ kind: 'shrink', floor: smaller });
  });

  it('is withdrawn by any record today, below the floor or a skip', () => {
    expect(adjustmentFor(HABIT, [...TWO_BLANK, row(0, 1)], TODAY, true)).toBeNull();
    expect(adjustmentFor(HABIT, [...TWO_BLANK, row(0, 0, 'floor')], TODAY, true)).toBeNull();
  });

  it('is only for a forming habit', () => {
    for (const lifecycle of ['established', 'paused', 'archived'] as const) {
      expect(adjustmentFor({ ...HABIT, lifecycle }, TWO_BLANK, TODAY, true)).toBeNull();
    }
  });

  it('offers a reminder when 깜빡함 is the most frequent reason', () => {
    const forgot = [row(3, 10), row(2, 0, 'cue'), row(1, 0, 'cue')];
    expect(adjustmentFor(HABIT, forgot, TODAY, true)).toMatchObject({ kind: 'reminder', forgot: true });
    // Already on, or not possible here: shrink.
    expect(adjustmentFor({ ...HABIT, reminder: REMINDER }, forgot, TODAY, true)).toMatchObject({ kind: 'shrink' });
    expect(adjustmentFor(HABIT, forgot, TODAY, false)).toMatchObject({ kind: 'shrink' });
  });

  it('shrinks when 깜빡함 came once, or another reason came more often', () => {
    expect(adjustmentFor(HABIT, [row(2, 0, 'cue')], TODAY, true)).toMatchObject({ kind: 'shrink' });
    const tooHard = [5, 4, 3].map((ago) => row(ago, 0, 'floor'));
    expect(adjustmentFor(HABIT, [...tooHard, row(2, 0, 'cue'), row(1, 0, 'cue')], TODAY, true)).toMatchObject({
      kind: 'shrink',
    });
  });

  it('offers a reminder, or nothing, when there is no amount to shrink', () => {
    for (const habit of [YES_NO, { ...HABIT, floor: 1 }]) {
      const entries = [row(3, 1)];
      expect(adjustmentFor(habit, entries, TODAY, true)).toMatchObject({ kind: 'reminder', forgot: false });
      expect(adjustmentFor(habit, entries, TODAY, false)).toBeNull();
      expect(adjustmentFor({ ...habit, reminder: REMINDER }, entries, TODAY, true)).toBeNull();
    }
  });
});

describe('nextAdjustment', () => {
  const second = { ...HABIT, id: 'h2', name: '걷기' };
  const both = [
    { habit: HABIT, entries: TWO_BLANK },
    { habit: second, entries: TWO_BLANK },
  ];

  it('takes the first habit in card order', () => {
    expect(nextAdjustment(both, [], TODAY, true)?.habit.id).toBe('h1');
  });

  it('leaves an answered habit alone for seven days', () => {
    const answeredOn = (daysAgo: number) => [{ habitId: 'h1', date: addDays(TODAY, -daysAgo) }];
    expect(nextAdjustment(both, answeredOn(6), TODAY, true)?.habit.id).toBe('h2');
    expect(nextAdjustment(both, answeredOn(7), TODAY, true)?.habit.id).toBe('h1');
  });

  it('offers nothing more on a day that holds an answer', () => {
    expect(nextAdjustment(both, [{ habitId: 'h1', date: TODAY }], TODAY, true)).toBeNull();
  });
});

describe('raiseFor (#205)', () => {
  /** `days` days in a row through yesterday. */
  const run = (days: number, actual: number) => Array.from({ length: days }, (_, i) => row(i + 1, actual));

  it.each([
    [1, 2],
    [3, 4],
    [5, 6],
    [10, 12],
    [20, 24],
  ])('raises a floor of %d to %d', (floor, raised) => {
    expect(raiseFor({ ...HABIT, floor }, run(7, floor), TODAY)).toMatchObject({ kind: 'raise', floor: raised });
  });

  it('waits for seven days in a row at the floor of today', () => {
    expect(raiseFor(HABIT, run(6, 10), TODAY)).toBeNull();
    expect(raiseFor(HABIT, [...run(6, 10), row(7, 9)], TODAY)).toBeNull();
    // Met by the floor of their day, but below the one just raised.
    const raised = { ...HABIT, pastFloors: [{ until: TODAY, floor: 8 }] };
    expect(raiseFor(raised, run(7, 8), TODAY)).toBeNull();
  });

  it('is withdrawn by a record today, and never reaches the target', () => {
    expect(raiseFor(HABIT, [...run(7, 10), row(0, 3)], TODAY)).toBeNull();
    expect(raiseFor({ ...HABIT, target: 12 }, run(7, 10), TODAY)).toBeNull();
    expect(raiseFor({ ...HABIT, target: 13 }, run(7, 10), TODAY)).toMatchObject({ floor: 12 });
  });

  it('is for a count habit in progress', () => {
    expect(raiseFor(YES_NO, run(7, 1), TODAY)).toBeNull();
    expect(raiseFor({ ...HABIT, lifecycle: 'paused' }, run(7, 10), TODAY)).toBeNull();
    expect(raiseFor({ ...HABIT, lifecycle: 'established' }, run(7, 10), TODAY)).not.toBeNull();
  });

  it('comes after any missed habit, and rests 28 days once declined', () => {
    const steady = { habit: HABIT, entries: run(7, 10) };
    const missed = { habit: { ...HABIT, id: 'h2' }, entries: TWO_BLANK };
    expect(nextAdjustment([steady, missed], [], TODAY, true)).toMatchObject({ kind: 'shrink', habit: { id: 'h2' } });

    const on = (daysAgo: number, declinedRaise: boolean) => [
      { habitId: 'h1', date: addDays(TODAY, -daysAgo), declinedRaise },
    ];
    expect(nextAdjustment([steady], on(7, false), TODAY, true)?.kind).toBe('raise');
    expect(nextAdjustment([steady], on(27, true), TODAY, true)).toBeNull();
    expect(nextAdjustment([steady], on(28, true), TODAY, true)?.kind).toBe('raise');
  });
});
