import type { Habit, HabitEntry } from '@/models';

import { archiveHabit, pauseHabit, resumeHabit } from './lifecycle';
import { dueReminders } from './reminders';

const TODAY = '2026-03-10';

const HABIT: Habit = {
  id: 'h1',
  name: '독서',
  statId: 'intelligence',
  kind: 'count',
  floor: 10,
  floorUnit: 'pages',
  lifecycle: 'forming',
  createdAt: '2026-01-01T00:00:00.000Z',
  reminder: { time: '21:00', timeZone: 'Asia/Seoul' },
};

const DUE = [{ habitId: 'h1', date: TODAY }];

/** An instant given as Seoul wall-clock time, whatever the runner's timezone. */
function seoul(date: string, time: string): Date {
  return new Date(`${date}T${time}+09:00`);
}

const AT_NINE = seoul(TODAY, '21:00:00');

function entry(over: Partial<HabitEntry>): HabitEntry {
  return {
    id: 'e1',
    habitId: 'h1',
    date: TODAY,
    timestamp: seoul(TODAY, '08:00:00').toISOString(),
    actual: 10,
    ...over,
  };
}

describe('dueReminders — the day must still be pending (ADR-0011)', () => {
  it('sends when today has no rows', () => {
    expect(dueReminders([HABIT], [], [], AT_NINE)).toEqual(DUE);
  });

  it.each([
    ['a floor-met activity', entry({ actual: 10 })],
    ['a partial', entry({ actual: 3 })],
    ['a skip', entry({ actual: 0, skipReason: 'cue' })],
    ['an exception skip', entry({ actual: 0, skipReason: 'exception' })],
  ])('does not send after %s', (_, row) => {
    expect(dueReminders([HABIT], [row], [], AT_NINE)).toEqual([]);
  });

  it("ignores yesterday's rows and another habit's rows", () => {
    const rows = [entry({ date: '2026-03-09' }), entry({ id: 'e2', habitId: 'h2' })];
    expect(dueReminders([HABIT], rows, [], AT_NINE)).toEqual(DUE);
  });
});

describe('dueReminders — the one-hour window', () => {
  it.each([
    ['20:59:59', []],
    ['21:00:00', DUE],
    ['21:59:59', DUE],
    ['22:00:00', []],
  ])('at %s', (time, expected) => {
    expect(dueReminders([HABIT], [], [], seoul(TODAY, time))).toEqual(expected);
  });

  it('does not carry a late-evening reminder past midnight', () => {
    const late: Habit = { ...HABIT, reminder: { time: '23:50', timeZone: 'Asia/Seoul' } };
    expect(dueReminders([late], [], [], seoul(TODAY, '23:59:59'))).toEqual(DUE);
    // The day it belonged to is no longer `pending`, and the new day's 23:50 is ahead.
    expect(dueReminders([late], [], [], seoul('2026-03-11', '00:05:00'))).toEqual([]);
  });
});

describe('dueReminders — at most once a day', () => {
  it('does not send again on a date already delivered', () => {
    expect(dueReminders([HABIT], [], DUE, AT_NINE)).toEqual([]);
  });

  it("is not blocked by yesterday's delivery or another habit's", () => {
    const deliveries = [
      { habitId: 'h1', date: '2026-03-09' },
      { habitId: 'h2', date: TODAY },
    ];
    expect(dueReminders([HABIT], [], deliveries, AT_NINE)).toEqual(DUE);
  });
});

describe('dueReminders — habits that are not running', () => {
  it('does not send for a paused or an archived habit', () => {
    const habits = [pauseHabit(HABIT, '2026-03-08'), archiveHabit(HABIT, '2026-03-08')];
    expect(dueReminders(habits, [], [], AT_NINE)).toEqual([]);
  });

  it('trusts the lifecycle even when no pause interval is stored', () => {
    expect(dueReminders([{ ...HABIT, lifecycle: 'archived' }], [], [], AT_NINE)).toEqual([]);
  });

  it('does not send for a date inside a pause interval (ADR-0003)', () => {
    const habit: Habit = { ...HABIT, pauses: [{ from: '2026-03-08', to: '2026-03-11' }] };
    expect(dueReminders([habit], [], [], AT_NINE)).toEqual([]);
  });

  it('sends again from the resume date, with the reminder unchanged', () => {
    const resumed = resumeHabit(pauseHabit(HABIT, '2026-03-08'), TODAY);
    expect(dueReminders([resumed], [], [], AT_NINE)).toEqual(DUE);
  });

  it('does not send for a habit without a reminder', () => {
    expect(dueReminders([{ ...HABIT, reminder: undefined }], [], [], AT_NINE)).toEqual([]);
  });
});

describe('dueReminders — today is the reminder time zone\'s today', () => {
  it('UTC 15:05 is already 00:05 of the next day in Seoul', () => {
    const midnight: Habit = { ...HABIT, reminder: { time: '00:00', timeZone: 'Asia/Seoul' } };
    const now = new Date('2026-03-10T15:05:00Z');
    expect(dueReminders([midnight], [entry({})], [], now)).toEqual([
      { habitId: 'h1', date: '2026-03-11' },
    ]);
  });

  it('judges each habit in its own time zone', () => {
    const now = new Date('2026-03-10T12:00:00Z');
    const utc: Habit = { ...HABIT, id: 'h2', reminder: { time: '12:00', timeZone: 'UTC' } };
    const elsewhere: Habit = { ...HABIT, id: 'h3', reminder: { time: '21:00', timeZone: 'UTC' } };
    expect(dueReminders([HABIT, utc, elsewhere], [], [], now)).toEqual([
      { habitId: 'h1', date: TODAY },
      { habitId: 'h2', date: TODAY },
    ]);
  });
});
