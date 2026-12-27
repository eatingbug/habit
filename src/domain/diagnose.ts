import type { DiagnosisComponent, DiagnosisFlag, Habit, HabitEntry, Severity } from '@/models';

import { COMPONENT_LABELS, SKIP_REASON_LABELS } from '@/config/copy';
import { TUNING } from '@/config/tuning';

import { type ClassifiedDay, dayStates, floorOn, isFloorMet } from './classify';
import { daysBetween, weekdayOf, windowEndingAt } from './dates';
import { floorCompletionRate } from './rates';

/**
 * Diagnosis engine — SPEC §4.4.
 *
 * All five rules read **day-states**, never rows, and they get those states from
 * `dayStates` so the ADR-0003 pause/scope asymmetry is expressed in exactly one place
 * (a date is dropped only when it is both out of scope *and* holds no rows — which is
 * why a skip logged inside a pause still speaks to Rules 2 and 5).
 *
 * The load-bearing invariant (ADR-0002, §7.3): a `missed` day never produces a flag or
 * a component attribution. It conflates "doing it but not logging" with "quietly
 * stopped", and the data cannot tell those apart — so a run of them triggers the §6.4
 * bulk-backfill prompt instead of a guess dressed up as a diagnosis.
 *
 * User-facing strings are Korean inline (no i18n layer in V1); `evidence` always cites
 * the real numbers, because it is rendered as the anti-rubber-stamp guardrail (§6.4).
 *
 * The two §4.4 rates themselves live in `./rates` (#14), where backfill's recovery is
 * what asserts them; Rules 1 and 4 only read `floorCompletionRate` from there.
 */

const WEEKDAY_NAMES = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

/**
 * A reason-bearing non-completion: the *only* day-state that attributes a component
 * (CONTEXT glossary). `isMiss` already encodes "not an `exception` skip".
 */
function isReasonedSkip(day: ClassifiedDay): boolean {
  return day.state === 'skip' && day.isMiss;
}

/**
 * An "engaged" day — one the user actually showed up for or gave a reason about
 * (§4.4). `missed` is deliberately not engaged: it says nothing about the design.
 */
function isEngaged(day: ClassifiedDay): boolean {
  return isFloorMet(day.state) || day.state === 'partial' || isReasonedSkip(day);
}

/** The `window` days ending at `asOfDate`, classified once and shared by every rule. */
function windowDays(
  habit: Habit,
  entries: HabitEntry[],
  asOfDate: string,
  window: number,
): ClassifiedDay[] {
  const dates = windowEndingAt(asOfDate, window);
  return dayStates(habit, entries, dates[0], dates[dates.length - 1], asOfDate);
}

function percent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** Rule 1 — the floor may be out of reach. */
function ruleFloorTooHigh(
  habit: Habit,
  entries: HabitEntry[],
  asOfDate: string,
): DiagnosisFlag[] {
  const window = TUNING.windows.floorRate;
  const rate = floorCompletionRate(entries, habit, asOfDate, window);
  if (rate == null || rate >= TUNING.diagnosis.lowFloorRateThreshold) return [];
  return [
    {
      component: 'floor',
      severity: 'warning',
      message: '최소량이 너무 높은지도 몰라요.',
      evidence: `최근 ${window}일 최소량 달성률 ${percent(rate)}`,
    },
  ];
}

/**
 * Rule 2 — one weekday's cue keeps failing.
 *
 * Reads **non-exception `skip` days only**. The earlier "misses" wording would, under
 * ADR-0001, pull in unrecorded days and manufacture exactly the false signal that ADR
 * names by example — *"you keep missing Tuesdays"* read off days that say nothing about
 * **why**. A weekday cluster of `missed` days belongs to the §6.4 backfill prompt.
 *
 * The spec's cluster shape is literal: `2+` on one weekday and **0 on every other**.
 */
function ruleCueClustering(
  habit: Habit,
  entries: HabitEntry[],
  asOfDate: string,
): DiagnosisFlag[] {
  const window = TUNING.windows.cueCluster;
  const skipDays = windowDays(habit, entries, asOfDate, window).filter(isReasonedSkip);
  if (skipDays.length < 2) return [];

  const weekdays = new Set(skipDays.map((day) => weekdayOf(day.date)));
  if (weekdays.size !== 1) return [];

  const dayName = WEEKDAY_NAMES[[...weekdays][0]];
  return [
    {
      component: 'cue',
      severity: 'warning',
      message: `${dayName} 언제·어디서가 자꾸 어긋나요.`,
      evidence: `못 했다고 찍은 ${skipDays.length}일 중 ${skipDays.length}일이 ${dayName}이에요`,
    },
  ];
}

/**
 * Rule 3 — the floor is solid but nothing grows. Count habits only: a yes/no habit has
 * no above-floor amount, so the rule would fire perpetually and pin it to a 🟡.
 *
 * "Weeks" here are the N trailing 7-day blocks ending at `asOfDate` rather than
 * calendar weeks, so the newest block is never a half week that fails the floor test
 * for a reason the user cannot act on. Growth is measured as the amount above the floor
 * (`sum - floor`), not the `over` day-state — a day of 7 against floor 5 / target 8 is
 * `done` yet clearly growing.
 */
function ruleStagnation(habit: Habit, entries: HabitEntry[], asOfDate: string): DiagnosisFlag[] {
  if (habit.kind !== 'count') return [];

  const weeks = TUNING.diagnosis.stagnationAboveFloorWeeks;
  const days = windowDays(habit, entries, asOfDate, weeks * 7);

  // Min-sample guard — the same one Rules 1 and 4 apply, for the same reason. Without
  // it one floor-exact day in an otherwise unrecorded week satisfies "floor met this
  // week", and the `load` attribution below would rest on days that are `missed`:
  // §7.3 forbids that outright and ADR-0002 routes such a history to the bulk-backfill
  // prompt instead. A habit tracked a few days every week still clears this and is
  // still diagnosable; one tracked three times in three weeks is not.
  if (days.filter(isEngaged).length < TUNING.diagnosis.minEngagedDaysForRate) return [];

  for (let block = 0; block < weeks; block += 1) {
    const inBlock = days.filter(
      (day) => Math.floor(daysBetween(day.date, asOfDate) / 7) === block,
    );
    const aboveFloor = inBlock.reduce((total, day) => total + Math.max(0, day.sum - floorOn(habit, day.date)), 0);
    if (aboveFloor > 0 || !inBlock.some((day) => isFloorMet(day.state))) return [];
  }

  return [
    {
      component: 'load',
      severity: 'warning',
      message: `최소량은 안정적인데 ${weeks}주 동안 성장이 없어요.`,
      evidence: `${weeks}주 동안 최소량을 넘긴 기록이 0회`,
    },
  ];
}

/** Rule 4 — an empty cue or identity outranks every pattern rule. */
function ruleFillDesignField(
  habit: Habit,
  entries: HabitEntry[],
  asOfDate: string,
): DiagnosisFlag[] {
  if (habit.cue && habit.identity) return [];

  const window = TUNING.windows.cuePrompt;
  const rate = floorCompletionRate(entries, habit, asOfDate, window);
  if (rate == null || rate >= TUNING.diagnosis.lowCompletionForCuePrompt) return [];

  // Cue first: it is the cheaper fix and the more common cause (§5's late introduction).
  const component: DiagnosisComponent = habit.cue ? 'identity' : 'cue';
  // 언제·어디서 and 이유 both end in a vowel, so both take 가.
  const label = COMPONENT_LABELS[component];
  return [
    {
      component,
      severity: 'critical',
      message: `${label}가 비어 있어요. 습관이 붙지 않는 가장 큰 이유일 수 있어요.`,
      evidence: `최근 ${window}일 달성률 ${percent(rate)}, ${label} 미설정`,
    },
  ];
}

const RULE5_MESSAGES: Record<'cue' | 'floor' | 'identity', string> = {
  cue: '깜빡해서 못 한 날이 반복돼요.',
  floor: '최소량이 부담이라 안 한 날이 반복돼요.',
  identity: '의미를 못 느껴 안 한 날이 반복돼요.',
};

const RULE5_THRESHOLD: Record<'cue' | 'floor' | 'identity', number> = {
  cue: TUNING.diagnosis.cueSkipThreshold,
  floor: TUNING.diagnosis.floorSkipThreshold,
  identity: TUNING.diagnosis.identitySkipThreshold,
};

/**
 * Rule 5 — the skip reason *is* a user-declared diagnosis (CONCEPT §5), so count it.
 *
 * Counted per **day** by its effective (latest) reason, not per row: §4.4 states all
 * rules read day-states, and that is also what keeps two skip rows on one day from
 * counting twice and what makes a skip day that a later activity row carried to the
 * floor drop out entirely. `exception` is never counted, consistent with `isMissDay`.
 */
function ruleSkipReasonAttribution(
  habit: Habit,
  entries: HabitEntry[],
  asOfDate: string,
): DiagnosisFlag[] {
  const window = TUNING.windows.skipReason;
  const days = windowDays(habit, entries, asOfDate, window).filter(isReasonedSkip);

  const flags: DiagnosisFlag[] = [];
  for (const reason of ['cue', 'floor', 'identity'] as const) {
    const count = days.filter((day) => day.skipReason === reason).length;
    if (count < RULE5_THRESHOLD[reason]) continue;
    flags.push({
      component: reason,
      severity: 'warning',
      message: RULE5_MESSAGES[reason],
      // The reason chip's own word, so the evidence names what the user tapped.
      evidence: `최근 ${window}일 중 '${SKIP_REASON_LABELS[reason]}' 사유로 못 했다고 찍은 날 ${count}일`,
    });
  }
  return flags;
}

const SEVERITY_RANK: Record<Severity, number> = { ok: 0, warning: 1, critical: 2 };

/**
 * One flag per component — the higher severity wins, so a Rule 4 `critical` cue is
 * never downgraded by a Rule 5 `warning` (§4.4). The surviving flag keeps its own
 * message and evidence; the earlier rule's position in the array is preserved.
 */
function dedupeByComponent(flags: DiagnosisFlag[]): DiagnosisFlag[] {
  const out: DiagnosisFlag[] = [];
  for (const flag of flags) {
    const at = out.findIndex((kept) => kept.component === flag.component);
    if (at === -1) out.push(flag);
    else if (SEVERITY_RANK[flag.severity] > SEVERITY_RANK[out[at].severity]) out[at] = flag;
  }
  return out;
}

/** SPEC §4.4 — runs every rule in order; the array may be empty (a healthy habit). */
export function diagnose(habit: Habit, entries: HabitEntry[], asOfDate: string): DiagnosisFlag[] {
  return dedupeByComponent([
    ...ruleFloorTooHigh(habit, entries, asOfDate),
    ...ruleCueClustering(habit, entries, asOfDate),
    ...ruleStagnation(habit, entries, asOfDate),
    ...ruleFillDesignField(habit, entries, asOfDate),
    ...ruleSkipReasonAttribution(habit, entries, asOfDate),
  ]);
}
