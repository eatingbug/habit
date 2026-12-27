import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ComponentProps, type ReactNode } from 'react';

import { TUNING } from '@/config/tuning';
import { RepositoryProvider } from '@/context/RepositoryContext';
import { LocalRepository, MemoryKV, type HabitRepository } from '@/data';
import { SKIP_REASON_LABELS } from '@/config/copy';
import { dayStates } from '@/domain/classify';
import { addDays } from '@/domain/dates';
import type { Habit, HabitEntry, SkipReason } from '@/models';

import { logAffordances, useQuickLog, type QuickLog, type StreakCelebration } from './useQuickLog';

/**
 * The hook seam (jest.config.js): a real `LocalRepository` over `MemoryKV`, so the
 * one-tap append and its undo are proven with no device and no component render.
 *
 * `today` and `now` are both injected — `timestamp` is the domain's ordering key
 * (§3.3), and with a real clock two appends in the same millisecond would fall
 * through to the random-UUID tiebreak.
 */

const TODAY = '2026-03-01';

/**
 * `LocalRepository.deleteEntry(id)` finds a row's bucket by enumerating the habits
 * that exist, so a fixture that seeds an entry without its habit is undeletable. Every
 * repository in this file therefore starts from a real habit.
 */
function habit(over: Partial<Habit> = {}): Habit {
  return {
    id: 'h1',
    name: '독서',
    statId: 'intellect',
    kind: 'count',
    floor: 5,
    floorUnit: '쪽',
    lifecycle: 'forming',
    createdAt: `${addDays(TODAY, -3)}T09:00:00.000Z`,
    ...over,
  };
}

async function repositoryWith(habits: Habit[] = [habit()], entries: HabitEntry[] = []) {
  const repository = new LocalRepository(new MemoryKV());
  for (const h of habits) await repository.upsertHabit(h);
  for (const e of entries) await repository.upsertEntry(e);
  return repository;
}

function wrapperFor(repository: HabitRepository) {
  return function Wrapper({ children }: { children: ReactNode }) {
    // `children` goes in as the third argument; the cast covers the prop it fills at runtime.
    const props = { repository } as ComponentProps<typeof RepositoryProvider>;
    return createElement(RepositoryProvider, props, children);
  };
}

/** A clock the test drives: each read is one minute later than the last. */
function stepClock() {
  let minute = 0;
  return () => {
    const at = new Date(`${TODAY}T09:00:00.000Z`);
    at.setUTCMinutes(minute);
    minute += 1;
    return at;
  };
}

function quickLog(repository: HabitRepository, date?: string) {
  let reloads = 0;
  const { result } = renderHook(
    () =>
      useQuickLog({
        today: TODAY,
        date,
        now: stepClock(),
        onChange: () => {
          reloads += 1;
        },
      }),
    { wrapper: wrapperFor(repository) },
  );
  return { result, reloads: () => reloads };
}

async function log(
  result: { current: QuickLog },
  target: Habit,
  actual: number,
  opts?: { note?: string; date?: string; id?: string },
): Promise<void> {
  await act(async () => {
    await result.current.logActivity(target, actual, opts);
  });
}

async function skip(
  result: { current: QuickLog },
  target: Habit,
  reason: SkipReason,
  opts?: { note?: string; date?: string; id?: string },
): Promise<void> {
  await act(async () => {
    await result.current.logSkip(target, reason, opts);
  });
}

function seededRow(over: Partial<HabitEntry> = {}): HabitEntry {
  return {
    id: 'seeded',
    habitId: 'h1',
    date: TODAY,
    timestamp: `${TODAY}T07:00:00.000Z`,
    actual: 2,
    ...over,
  };
}

async function rowsIn(repository: HabitRepository, from = addDays(TODAY, -5)) {
  return repository.getEntries('h1', from, TODAY);
}

describe('useQuickLog', () => {
  it('appends one activity row and names it on the undo toast', async () => {
    const repository = await repositoryWith();
    const { result, reloads } = quickLog(repository);

    expect(result.current.toast).toBeNull();

    await log(result, habit(), 3);

    const rows = await rowsIn(repository);
    expect(rows).toHaveLength(1);
    expect(result.current.toast?.entryId).toBe(rows[0].id);
    expect(result.current.toast?.message).toBe('기록됨');
    expect(result.current.toast?.detail).toBe('+3쪽');
    expect(reloads()).toBe(1);
  });

  it('reads ✓ 했어요 on a binary habit rather than the floor unit', async () => {
    const binary = habit({ id: 'b1', kind: 'binary', floor: 1, floorUnit: 'time' });
    const { result } = quickLog(await repositoryWith([binary]));

    await log(result, binary, 1);

    expect(result.current.toast?.detail).toBe(`✓ 했어요 · 별 +${TUNING.xpPerFloorCompletion}`);
  });

  it('appends a second one-tap log instead of overwriting the first (§3.3)', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository);

    await log(result, habit(), 5);
    await log(result, habit(), 1);

    const rows = await rowsIn(repository);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    expect(rows.reduce((sum, row) => sum + row.actual, 0)).toBe(6);
  });

  it('undoes only the row the toast named, leaving an older row of the day alone', async () => {
    const repository = await repositoryWith([habit()], [seededRow()]);
    const { result, reloads } = quickLog(repository);

    await log(result, habit(), 5);
    const appended = result.current.toast?.entryId;
    expect(appended).not.toBe('seeded');

    await act(async () => {
      await result.current.undoLast();
    });

    // Undo is by `id`, not "the newest row" — a concurrent append must survive it.
    const rows = await rowsIn(repository);
    expect(rows.map((row) => row.id)).toEqual(['seeded']);
    expect(result.current.toast).toBeNull();
    expect(reloads()).toBe(2);
  });

  it('leaves a row on an earlier date untouched when undoing today', async () => {
    const yesterday = addDays(TODAY, -1);
    const repository = await repositoryWith(
      [habit()],
      [seededRow({ id: 'yesterday', date: yesterday, timestamp: `${yesterday}T09:00:00.000Z` })],
    );
    const { result } = quickLog(repository);

    await log(result, habit(), 5);
    await act(async () => {
      await result.current.undoLast();
    });

    expect((await rowsIn(repository)).map((row) => row.id)).toEqual(['yesterday']);
  });

  it('does nothing on undo with no toast, and never undoes twice', async () => {
    const repository = await repositoryWith([habit()], [seededRow()]);
    const { result, reloads } = quickLog(repository);

    await act(async () => {
      await result.current.undoLast();
    });
    expect(reloads()).toBe(0);

    await log(result, habit(), 5);
    await act(async () => {
      await result.current.undoLast();
    });
    await act(async () => {
      await result.current.undoLast();
    });

    expect((await rowsIn(repository)).map((row) => row.id)).toEqual(['seeded']);
  });

  it('dismisses the toast without touching the row', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository);

    await log(result, habit(), 3);
    await act(async () => {
      result.current.dismissToast();
    });

    expect(result.current.toast).toBeNull();
    expect(await rowsIn(repository)).toHaveLength(1);
  });

  it('refuses a non-positive amount instead of writing a zero row (§3.3)', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository);

    await expect(result.current.logActivity(habit(), 0)).rejects.toThrow(RangeError);
    await expect(result.current.logActivity(habit(), -3)).rejects.toThrow(RangeError);

    expect(await rowsIn(repository)).toEqual([]);
    expect(result.current.toast).toBeNull();
  });

  describe('the undo window (§6.2 B6)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('keeps the toast until TUNING.undoToastMs elapses, then retires it', async () => {
      const { result } = quickLog(await repositoryWith());

      await log(result, habit(), 5);
      await act(async () => {
        jest.advanceTimersByTime(TUNING.undoToastMs - 1);
      });
      expect(result.current.toast).not.toBeNull();

      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(result.current.toast).toBeNull();
    });

    it('restarts the window on a second append instead of inheriting the first one', async () => {
      const { result } = quickLog(await repositoryWith());

      await log(result, habit(), 5);
      await act(async () => {
        jest.advanceTimersByTime(TUNING.undoToastMs - 1);
      });
      await log(result, habit(), 1);

      // The first toast's remaining millisecond must not retire the second toast.
      await act(async () => {
        jest.advanceTimersByTime(TUNING.undoToastMs - 1);
      });
      expect(result.current.toast).not.toBeNull();

      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(result.current.toast).toBeNull();
    });

    it('no-ops on undo once the window has elapsed, leaving the row in place', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await log(result, habit(), 5);
      const written = (await rowsIn(repository))[0].id;

      await act(async () => {
        jest.advanceTimersByTime(TUNING.undoToastMs);
      });
      await act(async () => {
        await result.current.undoLast();
      });

      // The row the user long forgot recording must not vanish under a stale press.
      expect((await rowsIn(repository)).map((row) => row.id)).toEqual([written]);
    });
  });
  describe('logActivity — the note on an activity row (#77)', () => {
    it('carries the note typed beside the amount', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await log(result, habit(), 3, { note: '아침에 읽음' });

      expect((await rowsIn(repository))[0].note).toBe('아침에 읽음');
    });

    it('trims the note, and omits the field for an empty or blank one', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await log(result, habit(), 1, { note: '  점심에 조금  ' });
      await log(result, habit(), 1, { note: '' });
      await log(result, habit(), 1, { note: '   ' });
      await log(result, habit(), 1);

      const [trimmed, ...rest] = await rowsIn(repository);
      expect(trimmed.note).toBe('점심에 조금');
      for (const row of rest) {
        expect('note' in row).toBe(false);
      }
    });

    it('carries the note on a backfilled row too (#14)', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository, addDays(TODAY, -1));

      await log(result, habit(), 5, { note: '어젯밤에 읽음' });

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(1);
      expect(rows[0].date).toBe(addDays(TODAY, -1));
      expect(rows[0].note).toBe('어젯밤에 읽음');
    });

    it('undoes the noted row whole — the note goes with it', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      await log(result, habit(), 3, { note: '아침에 읽음' });
      await act(async () => {
        await result.current.undoLast();
      });

      const rows = await rowsIn(repository);
      expect(rows.map((row) => row.id)).toEqual(['seeded']);
      expect(rows.some((row) => row.note != null)).toBe(false);
    });
  });

  describe('logSkip — the reason-tagged skip row (§6.2 B5)', () => {
    it('writes one zero-amount row carrying the reason', async () => {
      const repository = await repositoryWith();
      const { result, reloads } = quickLog(repository);

      await skip(result, habit(), 'cue');

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(1);
      expect(rows[0].actual).toBe(0);
      expect(rows[0].skipReason).toBe('cue');
      expect(rows[0].date).toBe(TODAY);
      expect(reloads()).toBe(1);
    });

    it('carries an optional note', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await skip(result, habit(), 'floor', { note: '허리가 아팠어요' });

      expect((await rowsIn(repository))[0].note).toBe('허리가 아팠어요');
    });

    it('omits the note field entirely for an empty or blank one', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await skip(result, habit(), 'exception', { note: '' });
      await skip(result, habit(), 'identity', { note: '   ' });
      await skip(result, habit(), 'cue');

      // A stored empty string would make "has a note" indistinguishable from "has none".
      for (const row of await rowsIn(repository)) {
        expect('note' in row).toBe(false);
      }
    });

    it('names the skip on the undo toast, and undoLast deletes that row', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      await skip(result, habit(), 'floor');

      const appended = result.current.toast?.entryId;
      expect(appended).not.toBe('seeded');
      expect(result.current.toast?.message).toBe('기록됨');
      expect(result.current.toast?.detail).toBe(SKIP_REASON_LABELS.floor);

      await act(async () => {
        await result.current.undoLast();
      });

      // One undo path for both row kinds — it deletes by id, so it needs no discriminator.
      expect((await rowsIn(repository)).map((row) => row.id)).toEqual(['seeded']);
      expect(result.current.toast).toBeNull();
    });

    it('appends rather than overwriting an earlier skip of the same day (§3.3)', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await skip(result, habit(), 'cue');
      await skip(result, habit(), 'identity');

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    });
  });

  /**
   * The log-time reward (#17 AC 6, AC 7). The wording itself is asserted in
   * `src/config/copy.test.ts`; what this seam proves is that the hook feeds
   * `describeLogEffect` the right three snapshots — the habit's whole history before
   * and after the write, and its stat's other habits — so the attribution on the
   * toast describes the log that actually landed.
   */
  describe('the log-time reward on the toast (#17, §6.2 Undo toast copy)', () => {
    it('holds the amount and 별 alone when the log raises the streak — the banner speaks', async () => {
      const { result } = quickLog(await repositoryWith());

      await log(result, habit(), 5);

      expect(result.current.toast?.message).toBe('기록됨');
      expect(result.current.toast?.detail).toBe(`+5쪽 · 별 +${TUNING.xpPerFloorCompletion}`);
      expect(result.current.toast?.sub).toBeUndefined();
      expect(result.current.celebration).not.toBeNull();
    });

    it('says how much is left to the floor on a partial log (AC 7)', async () => {
      const { result } = quickLog(await repositoryWith());

      await log(result, habit(), 3);

      // No 별 part: a `partial` day earns nothing (§4.2).
      expect(result.current.toast?.detail).toBe('+3쪽');
      expect(result.current.toast?.sub).toBe('조금이라도 했어요 · 최소량까지 2쪽 남았어요');
      expect(result.current.celebration).toBeNull();
    });

    it('says the same on a partial backfill, which names no day', async () => {
      const yesterday = addDays(TODAY, -1);
      const { result } = quickLog(await repositoryWith(), yesterday);

      await log(result, habit(), 3);

      expect(result.current.toast?.sub).toBe('조금이라도 했어요 · 최소량까지 2쪽 남았어요');
    });

    it('says 더 했어요 on another log of a day already celebrated', async () => {
      const { result } = quickLog(await repositoryWith());

      await log(result, habit(), 5);
      await log(result, habit(), 2);

      expect(result.current.toast?.detail).toBe(`+2쪽 · 별 +${2 * TUNING.xpPerAboveFloorUnit}`);
      expect(result.current.toast?.sub).toBe('더 했어요');
      // The second log does not raise the streak, so the first banner is not replaced.
      expect(result.current.celebration?.entryId).not.toBe(result.current.toast?.entryId);
    });

    it('says the target was passed when a later log passes it', async () => {
      const target = habit({ target: 8 });
      const { result } = quickLog(await repositoryWith([target]));

      await log(result, target, 5);
      await log(result, target, 4);

      expect(result.current.toast?.sub).toBe('목표까지 넘겼어요');
    });

    it('says the day is filled on a backfill that crosses the floor but leaves the streak', async () => {
      // Yesterday is blank, so the run before today is 0 whatever happens three days ago.
      const past = addDays(TODAY, -3);
      const { result } = quickLog(await repositoryWith(), past);

      await log(result, habit(), 5);

      expect(result.current.celebration).toBeNull();
      expect(result.current.toast?.sub).toBe('그날 몫을 채웠어요');
    });

    it('reads the level off the stat, so a sibling habit\'s XP counts toward it', async () => {
      const statId = 'intelligence';
      const sibling = habit({
        id: 'h2',
        statId,
        createdAt: `${addDays(TODAY, -10)}T09:00:00.000Z`,
      });
      // Six floor-met days: enough that the sibling alone sits below the level-1
      // threshold and one more habit's first floor day carries the stat over it.
      const siblingDays = [1, 2, 3, 4, 5, 6].map((n) =>
        seededRow({
          id: `s${n}`,
          habitId: 'h2',
          date: addDays(TODAY, -n),
          timestamp: `${addDays(TODAY, -n)}T07:00:00.000Z`,
          actual: 5,
        }),
      );
      const logged = habit({ statId });
      const { result } = quickLog(await repositoryWith([logged, sibling], siblingDays));

      expect(TUNING.xpPerFloorCompletion * 6).toBeLessThan(TUNING.statLevelThresholds[1]);
      expect(TUNING.xpPerFloorCompletion * 7).toBeGreaterThanOrEqual(TUNING.statLevelThresholds[1]);

      await log(result, logged, 5);

      expect(result.current.toast?.sub).toBe('지능 레벨 1로 올랐어요');
    });

    it('counts an archived sibling\'s XP toward the stat, so the level-up still reports', async () => {
      // ADR-0003: archiving a habit must not claw back XP a recorded day already
      // earned, so `statSiblings` filters no lifecycle. Same shape as the test above,
      // with the sibling archived — without that decision the stat would sit one habit
      // short of the threshold and the toast would report no level-up at all.
      const statId = 'intelligence';
      const archived = habit({
        id: 'h2',
        statId,
        lifecycle: 'archived',
        createdAt: `${addDays(TODAY, -10)}T09:00:00.000Z`,
      });
      const archivedDays = [1, 2, 3, 4, 5, 6].map((n) =>
        seededRow({
          id: `a${n}`,
          habitId: 'h2',
          date: addDays(TODAY, -n),
          timestamp: `${addDays(TODAY, -n)}T07:00:00.000Z`,
          actual: 5,
        }),
      );
      const logged = habit({ statId });
      const { result } = quickLog(await repositoryWith([logged, archived], archivedDays));

      expect(TUNING.xpPerFloorCompletion * 1).toBeLessThan(TUNING.statLevelThresholds[1]);
      expect(TUNING.xpPerFloorCompletion * 7).toBeGreaterThanOrEqual(TUNING.statLevelThresholds[1]);

      await log(result, logged, 5);

      expect(result.current.toast?.sub).toBe('지능 레벨 1로 올랐어요');
    });

    it('puts the reason on a skip toast and says 쉬었어요, never that the streak broke', async () => {
      const { result } = quickLog(await repositoryWith());

      await skip(result, habit(), 'cue');

      expect(result.current.toast?.message).toBe('기록됨');
      expect(result.current.toast?.detail).toBe(SKIP_REASON_LABELS.cue);
      expect(result.current.toast?.sub).toBe('쉬었어요');
      expect(result.current.celebration).toBeNull();
    });

    it('adds the note after 이유: on a skip that carries one', async () => {
      const { result } = quickLog(await repositoryWith());

      await skip(result, habit(), 'floor', { note: '피곤해요' });

      expect(result.current.toast?.detail).toBe(SKIP_REASON_LABELS.floor);
      expect(result.current.toast?.sub).toBe('쉬었어요 · 이유: 피곤해요');
    });

    it('says the streak stays on an exception skip', async () => {
      const { result } = quickLog(await repositoryWith());

      await skip(result, habit(), 'exception', { note: '출장' });

      expect(result.current.toast?.detail).toBe(SKIP_REASON_LABELS.exception);
      expect(result.current.toast?.sub).toBe('예외라서 연속은 그대로예요');
    });
  });

  /**
   * Streak celebration (§6.2 Streak celebration, #127). One condition: the habit's
   * current streak went up. Today's logs and backfills both follow it.
   */
  describe('the streak celebration (§6.2)', () => {
    const reading = habit({ statId: 'intelligence' });

    function floorDays(...daysAgo: number[]): HabitEntry[] {
      return daysAgo.map((n) =>
        seededRow({
          id: `d${n}`,
          date: addDays(TODAY, -n),
          timestamp: `${addDays(TODAY, -n)}T07:00:00.000Z`,
          actual: 5,
        }),
      );
    }

    it('drops a banner naming the habit, its new streak and this week', async () => {
      const { result } = quickLog(await repositoryWith([reading], floorDays(1)));

      await log(result, reading, 5);

      const celebration = result.current.celebration as StreakCelebration;
      expect(celebration).toMatchObject({
        kind: 'banner',
        entryId: result.current.toast?.entryId,
        streak: 2,
        line: '📖 독서 오늘 몫을 채웠어요',
      });
      expect(celebration.starLine).toBeUndefined();
      // 2026-03-01 is a Sunday, so it opens the week and only it is done this week.
      expect(celebration.week).toEqual([
        { label: '일', done: true, today: true },
        { label: '월', done: false, today: false },
        { label: '화', done: false, today: false },
        { label: '수', done: false, today: false },
        { label: '목', done: false, today: false },
        { label: '금', done: false, today: false },
        { label: '토', done: false, today: false },
      ]);
    });

    it('shows nothing for a partial log, which raises no streak', async () => {
      const { result } = quickLog(await repositoryWith([reading], floorDays(1)));

      await log(result, reading, 3);

      expect(result.current.celebration).toBeNull();
    });

    it('adds a ★ line to the same banner when one log meets both floor and target', async () => {
      const target = habit({ statId: 'intelligence', target: 8 });
      const { result } = quickLog(await repositoryWith([target]));

      await log(result, target, 8);

      expect(result.current.celebration).toMatchObject({
        kind: 'banner',
        streak: 1,
        starLine: `★ 목표까지 넘겼어요 · 별 +${TUNING.xpBonusTargetExceed}`,
      });
    });

    it('changes the copy when a backfill of yesterday raises the streak', async () => {
      const yesterday = addDays(TODAY, -1);
      // Floor 4: a total of 15 is its first total milestone on a floor of 5.
      const light = habit({ statId: 'intelligence', floor: 4 });
      const { result } = quickLog(await repositoryWith([light], floorDays(2, 3)), yesterday);

      await log(result, light, 4);

      expect(result.current.celebration).toMatchObject({
        kind: 'banner',
        streak: 3,
        line: '📖 독서 어제를 채워서 3일 연속이 됐어요',
      });
    });

    it('names an older backfilled date by its date', async () => {
      // Days 1 and 3 are done; filling day 2 joins them into a run of three.
      const twoDaysAgo = addDays(TODAY, -2);
      // Floor 4: a total of 15 is its first total milestone on a floor of 5.
      const light = habit({ statId: 'intelligence', floor: 4 });
      const { result } = quickLog(await repositoryWith([light], floorDays(1, 3)), twoDaysAgo);

      await log(result, light, 4);

      expect(result.current.celebration?.line).toBe('📖 독서 2월 27일을 채워서 3일 연속이 됐어요');
    });

    it('shows a popup on day 5 instead, with no bonus line for a count habit', async () => {
      const born = habit({ statId: 'intelligence', createdAt: `${addDays(TODAY, -10)}T09:00:00.000Z` });
      const { result } = quickLog(await repositoryWith([born], floorDays(1, 2, 3, 4)));

      await log(result, born, 5);

      expect(result.current.celebration).toMatchObject({ kind: 'milestone', streak: 5 });
      // `xpStreakBonus` has no day 5, so this day earns no bonus.
      expect(result.current.celebration).toHaveProperty('bonusLine', undefined);
    });

    it('puts the bonus 별 line in the popup when the day earns it', async () => {
      const meditation = habit({
        id: 'b1',
        name: '명상',
        statId: 'willpower',
        kind: 'binary',
        floor: 1,
        floorUnit: 'time',
        createdAt: `${addDays(TODAY, -10)}T09:00:00.000Z`,
      });
      const days = [1, 2, 3, 4].map((n) =>
        seededRow({
          id: `m${n}`,
          habitId: 'b1',
          date: addDays(TODAY, -n),
          timestamp: `${addDays(TODAY, -n)}T07:00:00.000Z`,
          actual: 1,
        }),
      );
      const { result } = quickLog(await repositoryWith([meditation], days));

      await log(result, meditation, 1);

      expect(result.current.celebration).toMatchObject({
        kind: 'milestone',
        streak: 5,
        line: '🧘 명상 오늘 몫을 채웠어요',
        bonusLine: `기념일 보너스 · 별 +${TUNING.binaryStreakMilestones[5]}`,
      });
    });

    it('celebrates one habit and one date once, even after a delete and a re-add', async () => {
      const { result } = quickLog(await repositoryWith([reading]));

      await log(result, reading, 5);
      expect(result.current.celebration).not.toBeNull();
      await act(async () => {
        await result.current.undoLast();
        result.current.dismissCelebration();
      });

      await log(result, reading, 5);

      expect(result.current.celebration).toBeNull();
      expect(result.current.toast?.sub).toBe('더 했어요');
    });

    it('replaces the open banner at once when another habit raises its streak', async () => {
      const other = habit({ id: 'h2', name: '턱걸이', statId: 'strength' });
      const { result } = quickLog(await repositoryWith([reading, other]));

      await log(result, reading, 5);
      await log(result, other, 5);

      expect(result.current.celebration?.line).toBe('💪 턱걸이 오늘 몫을 채웠어요');
      expect(result.current.celebration?.entryId).toBe(result.current.toast?.entryId);
    });

    it('never celebrates a skip', async () => {
      const { result } = quickLog(await repositoryWith([reading], floorDays(1)));

      await skip(result, reading, 'exception');

      expect(result.current.celebration).toBeNull();
    });

    describe('closing by itself', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      it('closes a milestone popup after 3 seconds', async () => {
        const born = habit({ statId: 'intelligence', createdAt: `${addDays(TODAY, -10)}T09:00:00.000Z` });
        const { result } = quickLog(await repositoryWith([born], floorDays(1, 2, 3, 4)));

        await log(result, born, 5);
        await act(async () => {
          jest.advanceTimersByTime(2_999);
        });
        expect(result.current.celebration?.kind).toBe('milestone');

        await act(async () => {
          jest.advanceTimersByTime(1);
        });
        expect(result.current.celebration).toBeNull();
      });

      it('closes a banner with the undo toast window', async () => {
        const { result } = quickLog(await repositoryWith([reading]));

        await log(result, reading, 5);
        await act(async () => {
          jest.advanceTimersByTime(TUNING.undoToastMs);
        });

        expect(result.current.celebration).toBeNull();
      });
    });
  });

  /** Total milestone (§6.2 Total milestone, #196). Floor 5 has them at 15, 25, 50, 100, … */
  describe('the total milestone (§6.2)', () => {
    const born = `${addDays(TODAY, -10)}T09:00:00.000Z`;
    const reading = habit({ statId: 'intelligence', createdAt: born });

    function past(daysAgo: number, actual: number): HabitEntry {
      const date = addDays(TODAY, -daysAgo);
      return seededRow({ id: `p${daysAgo}`, date, timestamp: `${date}T07:00:00.000Z`, actual });
    }

    it('opens a popup with the milestone, the days behind it and the next one', async () => {
      const { result } = quickLog(await repositoryWith([reading], [past(5, 45)]));

      await log(result, reading, 3);
      expect(result.current.celebration).toBeNull();
      await log(result, reading, 1);
      await log(result, reading, 1);

      expect(result.current.celebration).toEqual({
        entryId: result.current.toast?.entryId,
        kind: 'total',
        amount: '50쪽',
        line: '📖 독서 · 2일 동안 모은 양이에요',
        nextLine: '다음은 100쪽',
        streakLine: '🔥 1일 연속',
        starLine: undefined,
      });
    });

    it('celebrates a partial log too, and leaves its toast alone', async () => {
      const { result } = quickLog(await repositoryWith([reading], [past(5, 48)]));

      await log(result, reading, 2);

      expect(result.current.celebration).toMatchObject({ kind: 'total', streakLine: undefined });
      expect(result.current.toast?.sub).toBe('조금이라도 했어요 · 최소량까지 3쪽 남았어요');
    });

    it('goes inside a streak milestone popup instead of replacing it', async () => {
      const rows = [1, 2, 3, 4].map((n) => past(n, 5));
      const { result } = quickLog(await repositoryWith([reading], rows));

      await log(result, reading, 5);

      expect(result.current.celebration).toMatchObject({
        kind: 'milestone',
        streak: 5,
        totalLine: '🏁 지금까지 25쪽 · 다음은 50쪽',
      });
    });

    it('celebrates one milestone once, even after an undo and a re-add', async () => {
      const { result } = quickLog(await repositoryWith([reading], [past(5, 48)]));

      await log(result, reading, 2);
      await act(async () => {
        await result.current.undoLast();
        result.current.dismissCelebration();
      });
      await log(result, reading, 2);

      expect(result.current.celebration).toBeNull();
    });
  });

  describe('editEntry and removeEntry — the row correction path (#13)', () => {
    async function edit(result: { current: QuickLog }, entry: HabitEntry): Promise<void> {
      await act(async () => {
        await result.current.editEntry(entry);
      });
    }

    it('rewrites the row in place and never adds a second one (AC 1)', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result, reloads } = quickLog(repository);

      await edit(result, seededRow({ actual: 7, note: '한 챕터 더' }));

      const rows = await rowsIn(repository);
      // One row, same id — the repository upserts by id, so a correction can never
      // leave the original behind as a duplicate.
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe('seeded');
      expect(rows[0].actual).toBe(7);
      expect(rows[0].note).toBe('한 챕터 더');
      expect(reloads()).toBe(1);
    });

    it('keeps date and timestamp when the caller passes them through', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      await edit(result, seededRow({ actual: 4 }));

      // `upsertEntry` *replaces* the element, so this pins the caller contract: an
      // omitted `timestamp` would silently reorder the day (§3.3's ordering key).
      const rows = await rowsIn(repository);
      expect(rows[0].timestamp).toBe(`${TODAY}T07:00:00.000Z`);
      expect(rows[0].date).toBe(TODAY);
    });

    it('turns an activity row into a skip row, setting both fields (§3.3)', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      await edit(result, seededRow({ actual: 0, skipReason: 'floor', note: '너무 피곤' }));

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(1);
      expect(rows[0].actual).toBe(0);
      expect(rows[0].skipReason).toBe('floor');
      expect(rows[0].note).toBe('너무 피곤');
    });

    it('turns a skip row back into an activity row, dropping the reason entirely', async () => {
      const repository = await repositoryWith(
        [habit()],
        [seededRow({ actual: 0, skipReason: 'cue', note: '깜빡' })],
      );
      const { result } = quickLog(repository);

      await edit(result, seededRow({ actual: 3 }));

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(1);
      expect(rows[0].actual).toBe(3);
      // Absent, not `''` and not a leftover key: §3.3's discriminator is the
      // *presence* of a reason, so a lingering one would keep classifying the day skip.
      expect('skipReason' in rows[0]).toBe(false);
      expect('note' in rows[0]).toBe(false);
    });

    it('drops a note the user cleared rather than storing an empty string', async () => {
      const repository = await repositoryWith([habit()], [seededRow({ note: '옛 메모' })]);
      const { result } = quickLog(repository);

      await edit(result, seededRow({ note: '   ' }));

      expect('note' in (await rowsIn(repository))[0]).toBe(false);
    });

    it('refuses both shapes §3.3 forbids, leaving the row as it was', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      // A reason-less zero row — the same rejection `logActivity` makes.
      await expect(result.current.editEntry(seededRow({ actual: 0 }))).rejects.toThrow(RangeError);
      // A reason next to a positive amount: `classifyDay` would read this as `skip`
      // and silently discard the 5.
      await expect(
        result.current.editEntry(seededRow({ actual: 5, skipReason: 'floor' })),
      ).rejects.toThrow(RangeError);

      const rows = await rowsIn(repository);
      expect(rows).toHaveLength(1);
      expect(rows[0].actual).toBe(2);
      expect('skipReason' in rows[0]).toBe(false);
    });

    it('retires a live toast that names the row it just edited (D4)', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await log(result, habit(), 5);
      const appended = (await rowsIn(repository))[0];
      expect(result.current.toast?.entryId).toBe(appended.id);

      await edit(result, { ...appended, actual: 9 });

      // Otherwise 실행취소 stays armed on the row the user has just corrected, and one
      // press throws away both the correction and the original fact (§7.3).
      expect(result.current.toast).toBeNull();
      expect((await rowsIn(repository))[0].actual).toBe(9);
    });

    it('leaves a toast naming a different row armed when editing another one', async () => {
      const repository = await repositoryWith([habit()], [seededRow()]);
      const { result } = quickLog(repository);

      await log(result, habit(), 5);
      const appendedId = result.current.toast?.entryId;

      await edit(result, seededRow({ actual: 4 }));

      expect(result.current.toast?.entryId).toBe(appendedId);
    });

    it('deletes the named row and raises no toast (D5)', async () => {
      const repository = await repositoryWith(
        [habit()],
        [seededRow(), seededRow({ id: 'other', timestamp: `${TODAY}T08:00:00.000Z` })],
      );
      const { result, reloads } = quickLog(repository);

      await act(async () => {
        await result.current.removeEntry('seeded');
      });

      expect((await rowsIn(repository)).map((row) => row.id)).toEqual(['other']);
      // A toast presupposes 실행취소, and a delete has none to offer — the row is gone
      // and re-appending it would mint a different id.
      expect(result.current.toast).toBeNull();
      expect(reloads()).toBe(1);
    });

    it('retires a live toast that names the row it just deleted (D4)', async () => {
      const repository = await repositoryWith();
      const { result } = quickLog(repository);

      await log(result, habit(), 5);
      const appendedId = result.current.toast?.entryId as string;

      await act(async () => {
        await result.current.removeEntry(appendedId);
      });

      // Otherwise 실행취소 would try to delete a row that is already gone.
      expect(result.current.toast).toBeNull();
      expect(await rowsIn(repository)).toEqual([]);
    });
  });

  function dayOf(entries: HabitEntry[], target = habit()) {
    return dayStates(target, entries, TODAY, TODAY, TODAY)[0];
  }

  describe('logAffordances.skipReasonToday (D3 — the shared derivation)', () => {
    it('is the reason on a day holding only a skip', () => {
      const day = dayOf([seededRow({ actual: 0, skipReason: 'floor' })]);

      expect(day.state).toBe('skip');
      expect(logAffordances(habit(), day).skipReasonToday).toBe('floor');
    });

    it('is undefined on a day an activity row covers', () => {
      // §4.1 — activity overrides skip, so the day is no longer a skip day at all and
      // `dayStates` stops carrying a reason. The affordance follows the day's state.
      const day = dayOf([
        seededRow({ id: 's', actual: 0, skipReason: 'floor' }),
        seededRow({ id: 'a', actual: 5, timestamp: `${TODAY}T08:00:00.000Z` }),
      ]);

      expect(day.state).toBe('done');
      expect(logAffordances(habit(), day).skipReasonToday).toBeUndefined();
    });

    it('withholds the skip affordance once activity covers the day, and not before', () => {
      // The shared gate behind every log form's chips (D7).
      expect(logAffordances(habit(), undefined).skippable).toBe(true);
      expect(logAffordances(habit(), dayOf([])).skippable).toBe(true);
      // A skip-only day is still skippable — it is still on its first record.
      expect(
        logAffordances(habit(), dayOf([seededRow({ actual: 0, skipReason: 'cue' })])).skippable,
      ).toBe(true);
      // A sub-floor `partial` day already holds activity, so it is not.
      expect(logAffordances(habit(), dayOf([seededRow({ actual: 2 })])).skippable).toBe(false);
      expect(logAffordances(habit(), dayOf([seededRow({ actual: 5 })])).skippable).toBe(false);
    });

    it('is undefined on a day with no rows at all', () => {
      expect(logAffordances(habit(), dayOf([])).skipReasonToday).toBeUndefined();
      expect(logAffordances(habit(), undefined).skipReasonToday).toBeUndefined();
    });

    it('is the last reason of the domain total order when the day holds several', () => {
      const rows = [
        seededRow({ id: 'b', actual: 0, skipReason: 'identity', timestamp: `${TODAY}T09:00:00.000Z` }),
        seededRow({ id: 'a', actual: 0, skipReason: 'cue', timestamp: `${TODAY}T07:00:00.000Z` }),
      ];

      expect(logAffordances(habit(), dayOf(rows)).skipReasonToday).toBe('identity');
      // Permutation-invariant, as §7.3's total order requires.
      expect(logAffordances(habit(), dayOf([...rows].reverse())).skipReasonToday).toBe('identity');
    });
  });

  describe('logAffordances.defaultAmount / progress (#78 — the form reads one derivation)', () => {
    it('starts the day on the floor', () => {
      expect(logAffordances(habit(), undefined).defaultAmount).toBe(5);
      expect(logAffordances(habit(), dayOf([])).defaultAmount).toBe(5);
      // A skip-only day is still on its first record — its `actual: 0` is no amount.
      expect(
        logAffordances(habit(), dayOf([seededRow({ actual: 0, skipReason: 'cue' })])).defaultAmount,
      ).toBe(5);
    });

    it("is the day's last activity amount afterwards, in the domain total order", () => {
      const rows = [
        seededRow({ id: 'b', actual: 3, timestamp: `${TODAY}T09:00:00.000Z` }),
        seededRow({ id: 'a', actual: 2, timestamp: `${TODAY}T07:00:00.000Z` }),
      ];

      expect(logAffordances(habit(), dayOf(rows)).defaultAmount).toBe(3);
      expect(logAffordances(habit(), dayOf([...rows].reverse())).defaultAmount).toBe(3);
      // A later skip row is not an amount either.
      expect(
        logAffordances(
          habit(),
          dayOf([
            ...rows,
            seededRow({ id: 'c', actual: 0, skipReason: 'cue', timestamp: `${TODAY}T10:00:00.000Z` }),
          ]),
        ).defaultAmount,
      ).toBe(3);
    });

    it('is always 1 on a binary habit', () => {
      const binary = habit({ kind: 'binary', floor: 1 });

      expect(logAffordances(binary, dayOf([], binary)).defaultAmount).toBe(1);
      expect(logAffordances(binary, dayOf([seededRow({ actual: 1 })], binary)).defaultAmount).toBe(1);
    });

    it("is the domain's sum against the floor, with `remaining` clamped at 0", () => {
      expect(logAffordances(habit(), undefined).progress).toEqual({ sum: 0, floor: 5, remaining: 5 });
      expect(logAffordances(habit(), dayOf([seededRow({ actual: 2 })])).progress).toEqual({
        sum: 2,
        floor: 5,
        remaining: 3,
      });
      expect(logAffordances(habit(), dayOf([seededRow({ actual: 5 })])).progress).toEqual({
        sum: 5,
        floor: 5,
        remaining: 0,
      });
      expect(logAffordances(habit(), dayOf([seededRow({ actual: 9 })])).progress).toEqual({
        sum: 9,
        floor: 5,
        remaining: 0,
      });
    });
  });
});

/**
 * #22's recover-first prompt answers several past dates from one hook, so an append
 * may name its own date instead of the hook's. Asserted as properties of the local
 * clock, never as `Z` literals: the pin is local noon, and a literal would pass in one
 * timezone only.
 */
describe('a per-call date on the appends (#22)', () => {
  const past = addDays(TODAY, -2);

  it('writes a fill to the named date at local noon, and the next one a second later', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository);

    await log(result, habit(), 5, { date: past });
    await log(result, habit(), 5, { date: past });

    const rows = (await rowsIn(repository)).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    expect(rows.map((row) => row.date)).toEqual([past, past]);
    const [first, second] = rows.map((row) => new Date(row.timestamp));
    expect([first.getHours(), first.getMinutes(), first.getSeconds()]).toEqual([12, 0, 0]);
    expect(second.getTime() - first.getTime()).toBe(1_000);
  });

  it('writes a reasoned skip to the named date at local noon', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository);

    await skip(result, habit(), 'cue', { date: past });

    const rows = await rowsIn(repository);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: past, actual: 0, skipReason: 'cue' });
    expect(new Date(rows[0].timestamp).getHours()).toBe(12);
  });

  it('treats a per-call today as an ordinary log, even on a hook stepped back', async () => {
    const repository = await repositoryWith();
    const { result } = quickLog(repository, past);

    await log(result, habit(), 3, { date: TODAY });
    expect(result.current.toast?.sub).toBe('조금이라도 했어요 · 최소량까지 2쪽 남았어요');
    await skip(result, habit(), 'cue', { date: TODAY });

    const rows = await rowsIn(repository);
    expect(rows.map((row) => row.date)).toEqual([TODAY, TODAY]);
  });
});

/**
 * #171: a stored row is the success. Every read after the first stored row fails, so
 * the effect reads behind the toast cannot complete while the row itself is safe.
 */
class ReadsFailAfterWrite extends LocalRepository {
  private wrote = false;

  async upsertEntry(entry: HabitEntry): Promise<void> {
    await super.upsertEntry(entry);
    this.wrote = true;
  }
  getEntries(habitId: string, from: string, to: string): Promise<HabitEntry[]> {
    return this.wrote ? Promise.reject(new Error('network')) : super.getEntries(habitId, from, to);
  }
  getHabits(): Promise<Habit[]> {
    return this.wrote ? Promise.reject(new Error('network')) : super.getHabits();
  }
}

describe('a write that is stored but whose effect cannot be read (#171)', () => {
  it('resolves, names the stored row on a bare toast, and reloads', async () => {
    const kv = new MemoryKV();
    const repository = new ReadsFailAfterWrite(kv);
    await repository.upsertHabit(habit());
    const { result, reloads } = quickLog(repository);

    await log(result, habit(), 3);

    const rows = await new LocalRepository(kv).getEntries('h1', addDays(TODAY, -5), TODAY);
    expect(rows).toHaveLength(1);
    expect(result.current.toast?.entryId).toBe(rows[0].id);
    expect(result.current.toast?.message).toBe('기록됨');
    expect(result.current.toast?.detail).toBeUndefined();
    expect(result.current.celebration).toBeNull();
    expect(reloads()).toBe(1);
  });
});

/** #171: the server stores the row once, then the response is lost. */
class StoresThenRejectsOnce extends LocalRepository {
  private lost = false;

  async upsertEntry(entry: HabitEntry): Promise<void> {
    await super.upsertEntry(entry);
    if (!this.lost) {
      this.lost = true;
      throw new Error('timeout');
    }
  }
}

describe('a retry under the same id after a lost response (#171)', () => {
  it('keeps one row and still reports what the log earned', async () => {
    const repository = new StoresThenRejectsOnce(new MemoryKV());
    await repository.upsertHabit(habit());
    const { result } = quickLog(repository);

    await act(async () => {
      await expect(result.current.logActivity(habit(), 3, { id: 'sheet-1' })).rejects.toThrow('timeout');
    });
    await log(result, habit(), 3, { id: 'sheet-1' });

    const rows = await rowsIn(repository);
    expect(rows.map((row) => row.id)).toEqual(['sheet-1']);
    expect(result.current.toast?.entryId).toBe('sheet-1');
    expect(result.current.toast?.detail).toBe('+3쪽');
  });

  it('keeps a backfill retry on its noon pin', async () => {
    const repository = new StoresThenRejectsOnce(new MemoryKV());
    await repository.upsertHabit(habit());
    const { result } = quickLog(repository);
    const past = addDays(TODAY, -2);

    await act(async () => {
      await expect(
        result.current.logSkip(habit(), 'cue', { date: past, id: 'sheet-2' }),
      ).rejects.toThrow('timeout');
    });
    await skip(result, habit(), 'cue', { date: past, id: 'sheet-2' });

    const rows = await rowsIn(repository);
    expect(rows).toHaveLength(1);
    const pinned = new Date(rows[0].timestamp);
    expect([pinned.getHours(), pinned.getMinutes(), pinned.getSeconds()]).toEqual([12, 0, 0]);
  });
});
