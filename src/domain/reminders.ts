import type { Habit, HabitEntry } from '@/models';

import { isDateInScope } from './classify';

/**
 * Which reminders go out now — ADR-0011, ADR-0012.
 *
 * The only copy of the rule: the sending Edge Function imports this file.
 */

/** One habit's reminder on one local date. Also the shape of an already-sent record. */
export interface ReminderDay {
  habitId: string;
  /** 'YYYY-MM-DD' in the reminder's own time zone. */
  date: string;
}

/** A run this many minutes late no longer sends. Inside it, a missed run is made up. */
const SEND_WINDOW_MINUTES = 60;

/**
 * The reminders to send at `now`.
 *
 * `entries` and `deliveries` need to cover each habit's local today; other rows are
 * ignored. Any row at all means the day is no longer `pending`, so no reminder goes out.
 *
 * The window ends at local midnight even when it is shorter than an hour: past it, the
 * day the reminder was for is over and is no longer `pending`.
 */
export function dueReminders(
  habits: Habit[],
  entries: HabitEntry[],
  deliveries: ReminderDay[],
  now: Date,
): ReminderDay[] {
  const closed = new Set([...entries, ...deliveries].map(dayKey));

  const due: ReminderDay[] = [];
  for (const habit of habits) {
    if (habit.reminder == null) continue;
    if (habit.lifecycle === 'paused' || habit.lifecycle === 'archived') continue;

    const local = localClock(now, habit.reminder.timeZone);
    const elapsed = local.minutes - minutesOf(habit.reminder.time);
    if (elapsed < 0 || elapsed >= SEND_WINDOW_MINUTES) continue;
    if (!isDateInScope(habit, local.date)) continue;

    const day = { habitId: habit.id, date: local.date };
    if (!closed.has(dayKey(day))) due.push(day);
  }
  return due;
}

function dayKey({ habitId, date }: ReminderDay): string {
  return `${habitId} ${date}`;
}

/** Minutes since midnight of an 'HH:MM'. */
function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** The date and minutes since midnight that a wall clock in `timeZone` shows at `now`. */
function localClock(now: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;

  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    minutes: minutesOf(`${part('hour')}:${part('minute')}`),
  };
}
