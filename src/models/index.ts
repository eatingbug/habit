/** Domain entities — SPEC §3. All ids are UUID v4 strings. */

/** SPEC §3.1 — populated from `TUNING.stats`; not stored per-user in V1. */
export interface Stat {
  id: string;
  name: string;
  icon: string;
}

/** ADR-0003 — half-open `[from, to)`: the resume date is active again. */
export interface PauseInterval {
  /** 'YYYY-MM-DD' — first paused date. */
  from: string;
  /** 'YYYY-MM-DD' — first re-active date; absent ⇒ still paused. */
  to?: string;
  /**
   * The lifecycle resuming returns to. Absent ⇒ `'forming'`.
   *
   * **A declared deviation from the two-field type the documents give verbatim** —
   * SPEC §3.2 (`docs/SPEC.md:203–206`) *and*
   * `docs/adr/0003-paused-days-are-not-classified.md:28–31`, which per #19's 문서 권위
   * outranks the SPEC, so this deviates from the top authority and not merely from the
   * spec. Without it a resume cannot tell whether to restore `forming` or
   * `established` — writing `lifecycle: 'paused'` overwrote that value — and demoting
   * an established habit for having rested is exactly what ADR-0003's 지켜야 할 성질
   * forbids (`:94–95`). The full decision, and the alternatives weighed against it,
   * are in `docs/adr/0004-resume-restores-the-pre-pause-lifecycle.md`.
   */
  resumeTo?: 'forming' | 'established';
}

export type HabitKind = 'count' | 'binary';

export type Lifecycle = 'forming' | 'established' | 'paused' | 'archived';

/** ADR-0011 — at most one per habit. Independent of `cue`. */
export interface Reminder {
  /** 'HH:MM', 24-hour, minutes a multiple of 10. */
  time: string;
  /** IANA name, e.g. 'Asia/Seoul'. Decides which local day the reminder belongs to. */
  timeZone: string;
}

/** ADR-0012 — one browser's web push subscription. Belongs to a device, not to a habit. */
export interface ReminderSubscription {
  /** The push service's URL for this browser. Unique. */
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** ADR-0014 — a floor that a raise replaced. It holds for the days before `until`. */
export interface PastFloor {
  /** 'YYYY-MM-DD' — the first day of the raised floor. */
  until: string;
  floor: number;
}

/** SPEC §3.2. */
export interface Habit {
  id: string;
  name: string;
  /** FK → Stat.id */
  statId: string;
  kind: HabitKind;
  /** Always 1 for binary habits. */
  floor: number;
  /** `until` ASC, append-only. Absent ⇒ the floor was never raised. */
  pastFloors?: PastFloor[];
  /** e.g. 'reps', 'pages', 'min'; 'time' for binary. */
  floorUnit: string;
  /** Optional stretch goal, count only. Must satisfy `target > floor` (strict). */
  target?: number;
  /** Optional at creation (§5 — deliberate late introduction). */
  cue?: string;
  /** Optional execution method, separate from when to start (#185). */
  method?: string;
  /** Optional at creation (§5). */
  identity?: string;
  /** Optional emoji (§6.6). Absent ⇒ screens show the stat's icon. */
  icon?: string;
  lifecycle: Lifecycle;
  /** ISO-8601 UTC. */
  createdAt: string;
  /** ADR-0003 — non-overlapping, `from` ASC, append-only. */
  pauses?: PauseInterval[];
  /** Absent ⇒ reminders are off. Kept through a pause or an archive. */
  reminder?: Reminder;
}

export type SkipReason = 'cue' | 'floor' | 'exception' | 'identity';

/**
 * SPEC §3.3 — a raw fact, never a classified state. Multiple rows may share a
 * `(habitId, date)`; the day's state is computed by aggregation (§4.1).
 *
 * Row discriminator: an **activity row** has `actual > 0` and no `skipReason`; a
 * **skip row** has `actual: 0` and a `skipReason`. There is no `state`/`kind` field.
 */
export interface HabitEntry {
  id: string;
  habitId: string;
  /** 'YYYY-MM-DD' — AUTHORITATIVE for day-grouping. */
  date: string;
  /** ISO-8601 UTC — ordering & latest-skip tiebreak only. */
  timestamp: string;
  /** activity row: > 0 · skip row: 0 */
  actual: number;
  /** present ⇔ this is a skip row. */
  skipReason?: SkipReason;
  note?: string;
}

/** SPEC §3.3 — computed, never stored. */
export type DayState = 'pending' | 'missed' | 'partial' | 'done' | 'over' | 'skip';

export type LogType = 'note' | 'win' | 'mood' | 'idea';

/** SPEC §3.4 — standalone; deliberately no `habitId` link (CONCEPT §9.4). */
export interface FreeLog {
  id: string;
  /** 'YYYY-MM-DD' — set at creation; authoritative for grouping. */
  date: string;
  timestamp: string;
  type: LogType;
  text: string;
}

export type DiagnosisComponent = 'cue' | 'floor' | 'identity' | 'load';

export type Severity = 'ok' | 'warning' | 'critical';

/** SPEC §3.5. */
export interface DiagnosisFlag {
  component: DiagnosisComponent;
  severity: Severity;
  message: string;
  /** Cited data points — always rendered, never hidden (§6.4). */
  evidence: string;
}

export type ReflectionAction =
  | 'adjust_cue'
  | 'lower_floor'
  | 'raise_floor'
  | 'raise_target'
  | 'fill_cue'
  | 'fill_identity'
  | 'pause'
  | 'archive'
  | 'keep';

export interface HabitDesignSnapshot {
  floor: number;
  floorUnit: string;
  target?: number;
  cue?: string;
  /** Optional execution method, separate from when to start (#185). */
  method?: string;
  identity?: string;
}

/** SPEC §3.5. */
export interface ReflectionSession {
  id: string;
  habitId: string;
  /** 'YYYY-MM-DD' — Monday of the reflected week. */
  weekOf: string;
  flags: DiagnosisFlag[];
  /** Pre-selected by the engine. */
  suggestedAction: ReflectionAction;
  /** Set by the user on commit. */
  chosenAction: ReflectionAction;
  designBefore: HabitDesignSnapshot;
  designAfter: HabitDesignSnapshot;
  /** ISO-8601 UTC; absent until committed. */
  committedAt?: string;
}
