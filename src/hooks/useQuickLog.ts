import { useEffect, useRef, useState } from 'react';

import {
  celebrationLine,
  DAY_WORDS,
  habitIcon,
  milestoneBonusLine,
  monthDayLabel,
  nextTotalLine,
  skipToastLines,
  starLine,
  streakLine,
  streakPopupTotalLine,
  totalAmount,
  totalCelebrationLine,
  undoToastLines,
  UNDO_TOAST_COPY,
  WEEKDAY_LABELS,
  WRITE_FAILED_NOTE,
} from '@/config/copy';
import { TUNING } from '@/config/tuning';
import { useRepository } from '@/context/RepositoryContext';
import { buildBackfillActivity, buildBackfillSkip } from '@/domain/backfill';
import { type ClassifiedDay, dayStates, floorOn, isFloorMet } from '@/domain/classify';
import { addDays, weekdayOf } from '@/domain/dates';
import {
  computeStatLevel,
  computeStreak,
  describeLogEffect,
  milestoneBonusXP,
  type HabitWithEntries,
} from '@/domain/score';
import { habitTotal, nextTotalMilestone, reachedTotalMilestone } from '@/domain/totalMilestone';
import { localNoonOn, newId } from '@/lib/device';
import type { Habit, HabitEntry, SkipReason } from '@/models';

import { useFailure, type Failure } from './failure';
import { readHistory } from './history';

/**
 * The entry-write primitive — SPEC §6.1 / §6.2 (B1, B5, B6) and #13's row edit/delete.
 *
 * **Scope: every write to a `HabitEntry`** — the appends (`logActivity`, `logSkip`),
 * the undo (`undoLast`) and the corrections (`editEntry`, `removeEntry`). Wider than
 * the log form's appends alone, and deliberately so: `repository.upsertEntry`/`deleteEntry`
 * have exactly one caller in the app, and the toast invariant below is a
 * *cross-cutting* rule between appends and corrections (see `retireToastFor`) that a
 * second module writing rows could not honour. #15's journal needs the same two
 * corrections, and a second implementation of them is what would diverge.
 *
 * It also owns the **reading that shapes the control** (`logAffordances`). Splitting
 * that off was the mistake the first cut made: the amount a tap appends was then
 * computed identically in two hooks, and "does today already hold activity?" ended up
 * with two different implementations whose equivalence nothing named.
 *
 * Every logging surface goes through this hook: Today's composer, the Dashboard modal,
 * the habit detail's composer and the Reflection screen's recover-first prompt (#22).
 * There is deliberately **one** append/undo implementation, because the undo rule is
 * subtle enough that a second copy would eventually get it wrong — the id is minted
 * here, *before* the write, and carried on the toast, so 실행취소 deletes exactly the
 * row that was inserted. "Delete the newest row" would race a concurrent append and
 * throw away somebody else's fact.
 *
 * **No optimistic local mutation.** A write is followed by `onChange()`, and the
 * consuming hook reloads from the repository. The server is the single source of truth
 * (ADR-0005), so the reload is a round trip; a speculative in-memory mutation would
 * need a rollback path on failure that nothing here asks for (CLAUDE.md §2). This is a
 * decision, not a gap.
 *
 * **A stored row is a successful write (#171).** The reads after `upsertEntry` only
 * shape the toast and the celebration; if they fail, the append still resolves with a
 * bare toast. Rejecting there would invite a retry that stores the same activity twice.
 * A caller that can retry passes `opts.id`, so the retry overwrites its own row.
 *
 * **Where a failure is said.** A write started from a sheet rejects, and the sheet
 * says so and stays open for the retry. A write with no sheet (undo, Reflection's
 * answers, lifecycle) goes through `attempt`, and the screen's banner says so.
 *
 * The toast retires itself after `TUNING.undoToastMs`. Without a window it would
 * survive until the next append, leaving 실행취소 armed indefinitely — a press an hour
 * later would silently delete a row the user has long forgotten recording, which is a
 * stored fact lost (§7.3), not a cosmetic issue.
 *
 * `now` is a parameter for the same reason it is one on `useToday`: `timestamp` is the
 * domain's ordering key (§3.3), so a test has to be able to pin it.
 */

export interface QuickLogToast {
  /** The row 실행취소 will delete — minted before the write (§6.2 B6). */
  entryId: string;
  message: string;
  /**
   * The mono slot — the amount, and on an activity log the XP it earned. Absent when
   * the row is stored but its effect could not be read back (#171).
   */
  detail?: string;
  /**
   * The plain-text second half: what this log just unlocked (§4.2 C1). Absent on the
   * skip toast, which has no reward to attribute.
   */
  sub?: string;
}

/** One day of the celebration's week strip (`ReTodayStreak`'s `.wk`). */
export interface CelebrationDay {
  /** 일 … 토. */
  label: string;
  /** Floor met on that day. */
  done: boolean;
  today: boolean;
}

/**
 * The streak celebration (SPEC §6.2 Streak celebration) — ready to render.
 *
 * Raised by an activity log that makes the habit's **current** streak go up, on today
 * or by a backfill. Usually a `banner` that drops from the top. On a day of
 * `TUNING.binaryStreakMilestones` (5, 10, 20, 30, 60, 100) it is a `milestone` popup
 * instead, for count habits too.
 */
export interface StreakCelebration {
  /** The row that raised the streak. A new celebration replaces the open one at once. */
  entryId: string;
  kind: 'banner' | 'milestone';
  /** The streak after the log; drawn in `streak` ink before `CELEBRATION_COPY.streakSuffix`. */
  streak: number;
  /** "📖 독서 오늘 몫을 채웠어요", or the backfill's "… 어제를 채워서 13일 연속이 됐어요". */
  line: string;
  /** "★ 목표까지 넘겼어요 · 별 +N" when the same log passed the target. */
  starLine?: string;
  /** The popup's bonus 별 line, only when that day earns the bonus. */
  bonusLine?: string;
  /** "🏁 지금까지 800쪽 · 다음은 900쪽" when the same log reached a total milestone (popup only). */
  totalLine?: string;
  /** Sunday to Saturday of the week holding today. */
  week: CelebrationDay[];
}

/**
 * The total milestone popup (SPEC §6.2 Total milestone, #196). It takes the place of a
 * streak banner raised by the same log and carries that banner's words as lines. A streak
 * milestone popup keeps its place and carries the total as a line instead.
 */
export interface TotalCelebration {
  entryId: string;
  kind: 'total';
  /** "800쪽". */
  amount: string;
  /** "📖 독서 · 47일 동안 모은 양이에요". */
  line: string;
  /** "다음은 900쪽". */
  nextLine: string;
  /** "🔥 3일 연속" when the same log raised the streak. */
  streakLine?: string;
  starLine?: string;
}

export type Celebration = StreakCelebration | TotalCelebration;

/** The milestone popup closes by itself after 3 seconds (§6.2). */
export const MILESTONE_POPUP_MS = 3_000;

export interface QuickLog {
  /**
   * The live undo toast, or `null`. Replaced by each append, cleared by an undo or by
   * `TUNING.undoToastMs` elapsing.
   */
  toast: QuickLogToast | null;
  /**
   * 실패한 **실행취소**, 또는 `null` — 이 훅에서 실패가 사용자에게 닿을 길이 없는 유일한
   * 쓰기다. 나머지 넷(`logActivity`·`logSkip`·`editEntry`·`removeEntry`)은 계속 reject
   * 하고, `app/today.tsx`·`app/habit/[id].tsx`·`app/index.tsx` 의 작성기·편집기·기록 모달이
   * 그것을 받아 카드 안에서 말한다. 여기서 또 잡으면 한 실패에 배너가 둘이 뜬다.
   *
   * 실행취소만 다른 이유는 `LogOverlay` 의 호출부가 세 화면 모두 `void undoLast()` 이기
   * 때문이다 — 토스트에는 실패를 담을 자리가 없고, 실패하면 사용자는 지웠다고 믿은 기록이
   * 그대로 남은 것을 보게 된다.
   */
  failure: Failure | null;
  /**
   * Append one activity row, stamped now — or noon-pinned on a backfill (§6.3).
   * `opts.note` is the optional note typed beside the amount — it belongs to this row,
   * exactly as a skip's note belongs to its row (#77). `opts.date` names the day for
   * this one call, overriding the hook's `date` (see `logSkip`). `opts.id` is the row's
   * id when the caller holds one across retries (#171): a sheet mints it once per
   * opening, so a retry after a lost response overwrites its own row instead of adding
   * a second. Omitted, the id is minted here.
   *
   * Rejects `actual <= 0` — §3.3's invariant. A zero amount is not an activity row;
   * the state that means "didn't do it" is a skip row, which carries a reason.
   */
  logActivity(
    habit: Habit,
    actual: number,
    opts?: { note?: string; date?: string; id?: string },
  ): Promise<void>;
  /**
   * Append one **skip** row for today: `actual: 0` plus a reason (§3.3's row
   * discriminator, §6.2 B5). One chip tap is the whole gesture, so this takes the
   * reason directly — there is no confirm step and no second prompt.
   *
   * Deliberately **not** routed through `logActivity`: that function's `actual > 0`
   * guard is a §3.3 invariant, and loosening it so this could reuse it would let
   * `logActivity(habit, 0)` write a **reason-less zero row** — a row the domain says
   * cannot exist. The two functions share only the "mint the id, write, toast,
   * onChange" shape, which is four lines each and not worth an extraction (CLAUDE.md
   * §2).
   *
   * `opts.note` is the optional free-text note the user fills in *before* tapping a
   * chip, so the gesture stays two taps. The day it writes to is `opts.date` when
   * given, else the hook's `date`, which is `today` unless the caller stepped the date
   * control back (§6.2 B4) — so reason-tagging a past day is this same chip, on a
   * backfilled row (#14). `opts.date` is for a surface that answers several past days
   * at once — #22's recover-first prompt — and so has no single date to bind.
   * `opts.id` is `logActivity`'s, for the same retry.
   */
  logSkip(
    habit: Habit,
    reason: SkipReason,
    opts?: { note?: string; date?: string; id?: string },
  ): Promise<void>;
  /**
   * Rewrite one **existing** row, keyed on `entry.id` (#13). The repository upserts by
   * id, so this can never produce a duplicate row — and it *replaces* the stored
   * element, so every field the caller wants kept (`date`, `timestamp`) must be on the
   * object it passes.
   *
   * Enforces §3.3's row discriminator on both sides, which is what makes the
   * activity ↔ skip transition safe: an activity row is `actual > 0` with **no**
   * reason, a skip row is `actual: 0` **with** one. Either illegal shape is a
   * `RangeError` rather than a stored row the domain would misread — a
   * `skipReason` next to `actual: 5` classifies as `skip` and silently discards the 5.
   */
  editEntry(entry: HabitEntry): Promise<void>;
  /**
   * Delete one row by id (#13). No toast: see `retireToastFor`. The *consequence*
   * warning this deserves is derived on the screen's hook (`useToday.deletePreview`),
   * because only that hook holds the day's other rows.
   */
  removeEntry(entryId: string): Promise<void>;
  /**
   * Delete the row the toast names, by id. A no-op with no toast — including after
   * the toast's window elapsed, which is the whole point of the window.
   */
  undoLast(): Promise<void>;
  /** Retire the toast without touching the row. The auto-dismiss timer's own path. */
  dismissToast(): void;
  /**
   * The live celebration, or `null` (§6.2). Replaced by the next one at once,
   * with no queue. A popup closes after `MILESTONE_POPUP_MS`; a banner after
   * `TUNING.undoToastMs`, together with the toast beside it.
   */
  celebration: Celebration | null;
  dismissCelebration(): void;
}

export interface QuickLogOptions {
  /**
   * The day being recorded — 'YYYY-MM-DD'. Defaults to `today`; Today's date control
   * (§6.2 B4) steps it back, and every date but `today` makes the write a **backfill**
   * under the §6.3 rules.
   */
  date?: string;
  /**
   * True today. Not interchangeable with `date`: it is the §6.3 upper bound, and it is
   * what decides whether a write is an ordinary log or a backfill.
   */
  today: string;
  now?: () => Date;
  /** Called after both the append and the undo, so the consumer reloads. */
  onChange: () => void;
}

/**
 * What the log form on a habit's day starts from and offers (§6.2 B1, B2, C7a). Both
 * `TodayHabitRow` and `DashboardRow` extend this, and the habit detail's composer
 * reads it, so these fields are documented in one place instead of drifting apart in
 * three.
 */
export interface LogAffordances {
  /**
   * Does the day already hold at least one **activity** row?
   *
   * On a **binary** habit this is also the "already done" reading: its floor is 1, so
   * any activity row makes the day `done` and the control is shown completed and
   * disabled.
   */
  hasActivityToday: boolean;
  /**
   * The reason representing today when today is a **skip-only** day — what the chip
   * row shows as selected.
   *
   * Read straight off `day.skipReason`, which needs no extra condition: `dayStates`
   * populates it only when the day's state is `skip` (`classify.ts`), and §4.1's
   * precedence means a day holding any activity row is never in that state. So a day
   * an activity row covers already arrives here with no reason — the skip it holds
   * has no bearing on classification, misses or diagnosis, and must not be shown as
   * the day's answer.
   *
   * Derived here rather than in each screen for the same reason the field above is:
   * `TodayHabitRow` and `DashboardRow` both extend `LogAffordances`, so neither
   * screen reads `day.skipReason` itself and the two cannot drift.
   */
  skipReasonToday?: SkipReason;
  /**
   * May this day be reason-tagged as a skip at all? False once the day holds an
   * activity row.
   *
   * §4.1's precedence is the reason: activity overrides skip, so a skip row written
   * on such a day changes no state, no miss and no diagnosis. An affordance that
   * writes a row the domain will ignore tells the user something untrue, so both
   * surfaces withhold their skip affordance entirely.
   */
  skippable: boolean;
  /**
   * What the amount field starts prefilled with (B2). The day's first record gets the
   * habit's `floor` — "I did my minimum" is the dominant case; from the second record
   * on it gets the day's last activity amount, because a second log is usually another
   * helping of the same size. Binary has no amount to stage, so it is always 1 (§3.3).
   */
  defaultAmount: number;
  /**
   * The day's progress-to-floor line (C7a). `sum` is the domain's (`dayStates`), never
   * a second reduce of our own: two sums drift, and the visible failure is one line
   * contradicting the next. `remaining` clamps at 0.
   */
  progress: { sum: number; floor: number; remaining: number };
}

/**
 * The one derivation behind every logging surface — Today's composer, the Dashboard
 * modal and the habit detail's composer. `day` is optional because an empty paused day
 * has no state at all (ADR-0003) and is still loggable.
 *
 * The activity test is read off the **day's state**, which is legitimate only because
 * of §4.1's precedence: activity overrides skip, so `partial`/`done`/`over` are
 * exactly the states a day with ≥1 activity row can hold, and `skip`/`missed`/
 * `pending` are exactly those it cannot. A day carrying only a reason-tagged skip is
 * therefore still on its first record and still offers the full minimum.
 */
export function logAffordances(habit: Habit, day: ClassifiedDay | undefined): LogAffordances {
  const hasActivityToday = day != null && (day.state === 'partial' || isFloorMet(day.state));

  // Skip rows carry `actual: 0`, which is not a legal staged amount. `day.entries` is
  // already in the domain total order (`dayStates` sorts it), never the repository's.
  const activity = (day?.entries ?? []).filter((row) => row.actual > 0 && row.skipReason == null);
  const sum = day?.sum ?? 0;
  const floor = day == null ? habit.floor : floorOn(habit, day.date);

  return {
    hasActivityToday,
    skipReasonToday: day?.skipReason,
    skippable: !hasActivityToday,
    defaultAmount: habit.kind === 'count' ? (activity[activity.length - 1]?.actual ?? floor) : 1,
    progress: { sum, floor, remaining: Math.max(0, floor - sum) },
  };
}

export function useQuickLog({
  today,
  date = today,
  now = () => new Date(),
  onChange,
}: QuickLogOptions): QuickLog {
  const repository = useRepository();
  const { failure, attempt } = useFailure();
  const [toast, setToast] = useState<QuickLogToast | null>(null);
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  /**
   * `habitId:date` pairs already celebrated (§6.2: "One habit and one date celebrate
   * once. Deleting and re-adding a record does not celebrate again."). Held for the
   * life of the hook. Today is a tab that stays mounted, so that is the app session.
   */
  const celebrated = useRef(new Set<string>());

  /**
   * Is a write to `day` a backfill? Every write to a date other than `today` is,
   * and every one of them is stamped by `src/domain/backfill.ts` rather than by
   * `now()`.
   *
   * The reason is §7.3's total order `(timestamp ASC, id ASC)`: a backfill is
   * noon-pinned with a strictly increasing sub-noon offset per repeat, which is the
   * only thing that makes `effectiveSkipReason` deterministic. A wall clock on a past
   * day would order the row against that day's real rows by the hour the user happens
   * to be sitting at — 21:00 today would place a backfill after a 09:00 row it knows
   * nothing about. The pin is the day's **local** noon, read at the edge by
   * `localNoonOn` — the domain may not read a timezone (SPEC §2.2), and a UTC-noon
   * stamp would come back out of the feed as 21:00 in Seoul.
   */
  function isBackfillOn(day: string): boolean {
    return day !== today;
  }

  /**
   * The day's rows, read from the **repository** rather than taken from the caller's
   * loaded snapshot: `nextBackfillTimestamp` has to see every row already on the date,
   * or two backfills in one render both compute `T12:00:00` and the offsets stop being
   * strictly increasing.
   */
  function rowsOnDate(habitId: string, day: string): Promise<HabitEntry[]> {
    return repository.getEntries(habitId, day, day);
  }

  /** `rows` minus the one a retry is about to overwrite (#171). */
  function withoutRow(rows: HabitEntry[], entryId: string): HabitEntry[] {
    return rows.filter((row) => row.id !== entryId);
  }

  /**
   * A habit's **whole** history, `createdAt` through today. Not one day's rows: XP is
   * run-keyed (streak bonuses, milestones), so what a single log is worth can only be
   * read off the full run, and the upper bound is `today` even on a backfill for the
   * same reason `useToday` gives its XP delta one.
   */
  function fullHistory(habit: Habit): Promise<HabitEntry[]> {
    return readHistory(repository, habit, today);
  }

  /**
   * Every **other** habit mapped to the same stat, with its own full history —
   * `describeLogEffect`'s required fourth argument. A stat's level is the sum over all
   * its habits (§4.2), so a log can push the stat over a threshold that this habit's
   * own XP is nowhere near, and omitting the siblings would silently report this
   * habit's level instead.
   *
   * Lifecycle is not filtered: archiving a habit must not claw back XP a recorded day
   * already earned (ADR-0003), so the level it contributed to stays where it is.
   */
  async function statSiblings(habit: Habit): Promise<HabitWithEntries[]> {
    const habits = await repository.getHabits();
    return Promise.all(
      habits
        .filter((other) => other.id !== habit.id && other.statId === habit.statId)
        .map(async (other) => ({ habit: other, entries: await fullHistory(other) })),
    );
  }

  function dismissToast() {
    setToast(null);
  }

  /**
   * The undo window. Keyed on the toast's `entryId`, so a second append **restarts**
   * it rather than inheriting the first one's remaining time, and the cleanup cancels
   * the timer of a toast that was undone or replaced. Retiring goes through
   * `dismissToast`, so there is one way for a toast to end.
   */
  const liveToastId = toast?.entryId;
  useEffect(() => {
    if (liveToastId == null) return;

    const timer = setTimeout(dismissToast, TUNING.undoToastMs);
    return () => clearTimeout(timer);
  }, [liveToastId]);

  function dismissCelebration() {
    setCelebration(null);
  }

  /** Same shape as the undo window: keyed on the row, so a replacement restarts it. */
  const liveCelebrationId = celebration?.entryId;
  const liveCelebrationKind = celebration?.kind;
  useEffect(() => {
    if (liveCelebrationId == null) return;

    const timer = setTimeout(
      dismissCelebration,
      liveCelebrationKind === 'banner' ? TUNING.undoToastMs : MILESTONE_POPUP_MS,
    );
    return () => clearTimeout(timer);
  }, [liveCelebrationId, liveCelebrationKind]);

  /**
   * The celebration for one activity log, or `null` when the current streak did not go
   * up or this habit and date were already celebrated. The streak is `computeStreak`
   * through **today** over the whole history, before and after the write, so a backfill
   * that re-joins two runs counts exactly as the domain counts it (ADR-0001).
   */
  function celebrationFor(
    habit: Habit,
    entryId: string,
    day: string,
    before: HabitEntry[],
    after: HabitEntry[],
    effect: ReturnType<typeof describeLogEffect>,
  ): StreakCelebration | null {
    const streakBefore = computeStreak(before, habit, today);
    const streak = computeStreak(after, habit, today);
    if (streak <= streakBefore) return null;

    const isMilestone = TUNING.binaryStreakMilestones[streak] != null;
    // The bonus this very day earned: the binary ladder's delta, or a count habit's
    // once-only longevity bonus (`describeLogEffect` already decided it was new).
    const bonus =
      effect.streakMilestoneHit !== streak
        ? 0
        : habit.kind === 'binary'
          ? milestoneBonusXP(after, habit) - milestoneBonusXP(before, habit)
          : (TUNING.xpStreakBonus[streak] ?? 0);

    const weekStart = addDays(today, -weekdayOf(today));
    const states = new Map(
      dayStates(habit, after, weekStart, addDays(weekStart, 6), today).map((d) => [d.date, d.state]),
    );

    return {
      entryId,
      kind: isMilestone ? 'milestone' : 'banner',
      streak,
      line: celebrationLine({
        icon: habitIcon(habit),
        name: habit.name,
        streak,
        filledDay:
          day === today ? undefined : day === addDays(today, -1) ? DAY_WORDS.yesterday : monthDayLabel(day),
      }),
      starLine: effect.pushedToOver ? starLine(TUNING.xpBonusTargetExceed) : undefined,
      bonusLine: isMilestone && bonus > 0 ? milestoneBonusLine(bonus) : undefined,
      week: WEEKDAY_LABELS.map((label, index) => {
        const date = addDays(weekStart, index);
        return { label, done: isFloorMet(states.get(date)), today: date === today };
      }),
    };
  }

  /**
   * `streak` joined with the total milestone this log reached, so one log opens one thing.
   * A milestone is celebrated once per session, like a streak day.
   */
  function withTotal(
    habit: Habit,
    entryId: string,
    before: HabitEntry[],
    after: HabitEntry[],
    streak: StreakCelebration | null,
  ): Celebration | null {
    const { total, days } = habitTotal(habit, after);
    const reached = reachedTotalMilestone(habitTotal(habit, before).total, total, habit.floor);
    const key = `${habit.id}:total:${reached}`;
    if (reached == null || celebrated.current.has(key)) return streak;
    celebrated.current.add(key);

    const next = nextTotalMilestone(total, habit.floor);
    if (streak?.kind === 'milestone') {
      return { ...streak, totalLine: streakPopupTotalLine(habit, reached, next) };
    }
    return {
      entryId,
      kind: 'total',
      amount: totalAmount(habit, reached),
      line: totalCelebrationLine(habit, days),
      nextLine: nextTotalLine(habit, next),
      streakLine: streak == null ? undefined : streakLine(streak.streak),
      starLine: streak?.starLine,
    };
  }

  async function logActivity(
    habit: Habit,
    actual: number,
    opts: { note?: string; date?: string; id?: string } = {},
  ): Promise<void> {
    if (!(actual > 0)) {
      throw new RangeError('활동 기록의 양은 0보다 커야 합니다 — 0은 건너뛰기입니다 (§3.3).');
    }

    // Minted here, not by the repository: the toast has to name the row before the
    // write so undo can never resolve to a different one.
    const entryId = opts.id ?? newId();
    const note = opts.note?.trim();
    const day = opts.date ?? date;
    const isBackfill = isBackfillOn(day);
    // Read **before** the write: `describeLogEffect` identifies the new row by the
    // id-set difference between the two snapshots, so a `before` taken afterwards
    // would contain the row and report that nothing happened.
    // A retry may find its own row already stored (#171); it is not part of "before".
    const before = withoutRow(await fullHistory(habit), entryId);

    await repository.upsertEntry({
      ...(isBackfill
        ? {
            // The builder's own `actual` is the habit's floor — the amount its one-tap
            // fill writes. The composer may have staged another, and the amount is the
            // caller's; what the builder contributes is the noon pin and the §6.3
            // range assertion, which is why it is called either way.
            ...buildBackfillActivity(
              habit,
              day,
              localNoonOn(day),
              withoutRow(await rowsOnDate(habit.id, day), entryId),
              entryId,
              today,
            ),
            actual,
          }
        : {
            id: entryId,
            habitId: habit.id,
            // `date` is the authoritative day (§3.3); `timestamp` only orders within it.
            date: day,
            timestamp: now().toISOString(),
            actual,
          }),
      // Absent, not empty — the same rule as `logSkip`.
      note: note != null && note.length > 0 ? note : undefined,
    });

    /**
     * Re-read rather than compose `[...before, row]`: this hook does no optimistic
     * local mutation (see the module docblock), and `rowsOnDate` above already takes
     * the repository as the authority on what a date holds.
     */
    let after: HabitEntry[];
    let siblings: HabitWithEntries[];
    try {
      after = await fullHistory(habit);
      siblings = await statSiblings(habit);
    } catch {
      // The row is stored, so the write succeeded (#171). Rejecting here would let the
      // sheet retry and store the same activity twice; the toast drops the effect
      // lines and the celebration, and the reload below reports its own failure.
      setToast({ entryId, message: UNDO_TOAST_COPY.title });
      onChange();
      return;
    }
    const effect = describeLogEffect(before, after, habit, siblings);

    const key = `${habit.id}:${day}`;
    const alreadyCelebrated = celebrated.current.has(key);
    const raised = alreadyCelebrated
      ? null
      : celebrationFor(habit, entryId, day, before, after, effect);
    if (raised != null) celebrated.current.add(key);
    const shown = withTotal(habit, entryId, before, after, raised);
    if (shown != null) setCelebration(shown);
    // The domain's sum for the day, never a second reduce of our own (C7a).
    const sumOnDay = dayStates(habit, after, day, day, today)[0]?.sum ?? 0;

    setToast({
      entryId,
      message: UNDO_TOAST_COPY.title,
      ...undoToastLines({
        habit,
        actual,
        // Field by field, not `...effect`: `undoToastLines` takes primitives because
        // `src/config` is below `src/domain` (§2.2), and this hook is UI, so it is the
        // one layer allowed to read both.
        xpGained: effect.xpGained,
        remainingToFloor: effect.showedUp ? Math.max(0, floorOn(habit, day) - sumOnDay) : 0,
        statLevelUp: effect.statLevelUp,
        statName: TUNING.stats.find((stat) => stat.id === habit.statId)?.name,
        // The **number** behind `effect.statLevelUp`, which is only a boolean. Over
        // the same array `describeLogEffect` scored, so the line and the flag can
        // never disagree; §4.2 requires that anything reporting a level use this
        // function rather than reading the thresholds itself.
        statLevel: computeStatLevel(habit.statId, [{ habit, entries: after }, ...siblings]),
        pushedToOver: effect.pushedToOver,
        floorCrossed: effect.floorCrossedToday,
        celebrated: raised != null,
        alreadyCelebrated,
        isBackfill,
      }),
    });
    onChange();
  }

  async function logSkip(
    habit: Habit,
    reason: SkipReason,
    opts: { note?: string; date?: string; id?: string } = {},
  ): Promise<void> {
    // Same shape as `logActivity`: minted before the write, so the toast names the
    // row undo will delete and can never resolve to a different one.
    const entryId = opts.id ?? newId();
    const note = opts.note?.trim();
    const day = opts.date ?? date;

    await repository.upsertEntry({
      ...(isBackfillOn(day)
        ? buildBackfillSkip(
            habit,
            day,
            localNoonOn(day),
            withoutRow(await rowsOnDate(habit.id, day), entryId),
            entryId,
            reason,
            today,
          )
        : {
            id: entryId,
            habitId: habit.id,
            date: day,
            timestamp: now().toISOString(),
            actual: 0,
            skipReason: reason,
          }),
      // Absent, not empty: a stored '' would be indistinguishable from a real note.
      note: note != null && note.length > 0 ? note : undefined,
    });

    // §6.2 Undo toast copy: the same `기록됨`, then the reason, then what it means.
    // A skip never celebrates: the banner is for a habit reaching its floor.
    setToast({
      entryId,
      message: UNDO_TOAST_COPY.title,
      ...skipToastLines({ reason, note: note != null && note.length > 0 ? note : undefined }),
    });
    onChange();
  }

  /**
   * The cross-cutting toast rule: a correction to the row a live toast names
   * **retires that toast at once**.
   *
   * Both directions are a stored fact lost (§7.3) otherwise. After a delete, 실행취소
   * would try to delete a row that is already gone. After an edit, 실행취소 would
   * delete the row the user has just corrected — throwing away the correction *and*
   * the original fact in one press, on a control still labelled as undoing an append.
   */
  function retireToastFor(entryId: string) {
    if (toast?.entryId === entryId) dismissToast();
  }

  async function editEntry(entry: HabitEntry): Promise<void> {
    // §3.3's row discriminator, as one expression: the reason decides which shape the
    // row must have. `logActivity`'s own `actual > 0` guard is left exactly as it is —
    // it is the only thing stopping a reason-less zero row on the append path.
    const isSkipRow = entry.skipReason != null;
    if (isSkipRow ? entry.actual !== 0 : !(entry.actual > 0)) {
      throw new RangeError(
        '활동 기록은 0보다 큰 양이어야 하고, 건너뛰기는 양 0과 사유를 함께 가져야 합니다 (§3.3).',
      );
    }

    const note = entry.note?.trim();

    await repository.upsertEntry({
      ...entry,
      // Absent, not empty — same rule as `logSkip`: a stored '' would be
      // indistinguishable from a real note, so clearing the field must remove it.
      note: note != null && note.length > 0 ? note : undefined,
    });

    retireToastFor(entry.id);
    onChange();
  }

  async function removeEntry(entryId: string): Promise<void> {
    await repository.deleteEntry(entryId);
    retireToastFor(entryId);
    // Deliberately no new toast. `QuickLogToast` presupposes 실행취소, and
    // there is no undo of a delete to offer — the row is gone from the repository, and
    // re-appending it would mint a different id. The feed losing the line is the
    // confirmation; an edit's confirmation is the line changing.
    onChange();
  }

  async function undoLast(): Promise<void> {
    if (toast == null) return;

    const { entryId } = toast;
    await attempt(WRITE_FAILED_NOTE, async () => {
      await repository.deleteEntry(entryId);
      // Cleared before the reload: a second press must not try to delete a gone row.
      dismissToast();
      onChange();
    });
  }

  return {
    toast,
    failure,
    logActivity,
    logSkip,
    editEntry,
    removeEntry,
    undoLast,
    dismissToast,
    celebration,
    dismissCelebration,
  };
}
