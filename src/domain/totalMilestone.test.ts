import type { Habit, HabitEntry } from '@/models';

import { habitTotal, nextTotalMilestone, reachedTotalMilestone } from './totalMilestone';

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

function row(date: string, actual: number, over: Partial<HabitEntry> = {}): HabitEntry {
  return { id: `${date}-${actual}-${over.id ?? ''}`, habitId: 'h1', date, timestamp: `${date}T09:00:00.000Z`, actual, ...over };
}

/** The first `count` milestones of a floor. */
function ladder(floor: number, count: number): number[] {
  const marks: number[] = [];
  for (let i = 0; i < count; i++) marks.push(nextTotalMilestone(marks[i - 1] ?? 0, floor));
  return marks;
}

describe('habitTotal', () => {
  it('sums a count habit and counts its active days, below the floor too', () => {
    const entries = [row('2026-03-01', 4), row('2026-03-01', 6, { id: 'b' }), row('2026-03-03', 2)];
    expect(habitTotal(HABIT, entries)).toEqual({ total: 12, days: 2 });
  });

  it('counts a yes/no habit by day, however many rows the day holds', () => {
    const entries = [row('2026-03-01', 1), row('2026-03-01', 1, { id: 'b' }), row('2026-03-02', 1)];
    expect(habitTotal({ ...HABIT, kind: 'binary', floor: 1 }, entries)).toEqual({ total: 2, days: 2 });
  });

  it('ignores a skip row', () => {
    expect(habitTotal(HABIT, [row('2026-03-01', 0, { skipReason: 'cue' })])).toEqual({ total: 0, days: 0 });
  });

  it('does not drift on decimal amounts', () => {
    expect(habitTotal(HABIT, [row('2026-03-01', 1.1), row('2026-03-02', 2.2)]).total).toBe(3.3);
  });
});

describe('nextTotalMilestone', () => {
  it.each([
    [1, [3, 5, 10, 20, 30]],
    [2, [6, 10, 20, 40, 60]],
    [5, [15, 25, 50, 100, 150]],
    [7, [15, 25, 50, 100, 150]],
    [10, [30, 50, 100, 200, 300]],
    [20, [60, 100, 200, 400, 600]],
  ])('floor %d', (floor, marks) => {
    expect(ladder(floor, 5)).toEqual(marks);
  });

  it('is strictly above a total that sits on a milestone', () => {
    expect(nextTotalMilestone(800, 10)).toBe(900);
  });

  it('is never more than ten floors away', () => {
    for (let floor = 1; floor <= 120; floor += 0.5) {
      const marks = ladder(floor, 6);
      marks.forEach((mark, i) => expect(mark - (marks[i - 1] ?? 0)).toBeLessThanOrEqual(floor * 10));
    }
  });
});

describe('reachedTotalMilestone', () => {
  it('names the milestone a log reached, exactly or past it', () => {
    expect(reachedTotalMilestone(780, 800, 10)).toBe(800);
    expect(reachedTotalMilestone(780, 840, 10)).toBe(800);
  });

  it('names only the highest when a log passes several', () => {
    expect(reachedTotalMilestone(0, 120, 10)).toBe(100);
  });

  it('is undefined when none was reached', () => {
    expect(reachedTotalMilestone(780, 799, 10)).toBeUndefined();
    expect(reachedTotalMilestone(800, 810, 10)).toBeUndefined();
  });
});
