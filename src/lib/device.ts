/**
 * The two readings of the device that the pure layers must not make — the local clock
 * and the id source (SPEC §2.2: `src/domain` and `src/data` stay pure and clock-free).
 *
 * Both were born inline in a screen and are now shared, so they live here rather than
 * being copied: a second `localToday` would be a second timezone bug waiting to
 * happen, and a second UUID fallback a second chance to emit a colliding id.
 */

/**
 * 'YYYY-MM-DD' for the device's *local* day. A date string is the user's declared
 * local day (§3.3), so `toISOString()` is wrong here: east or west of UTC it would
 * label the wrong day `pending`. Pass an instant to read the local day it fell on.
 */
export function localToday(now: Date = new Date()): string {
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * "HH:MM" on the device's **local** wall clock — how a row's UTC `timestamp`, or now,
 * reads to the user (the feed's time column, B3's "지금 14:20").
 */
export function localClock(at: string | Date): string {
  const time = typeof at === 'string' ? new Date(at) : at;
  return `${`${time.getHours()}`.padStart(2, '0')}:${`${time.getMinutes()}`.padStart(2, '0')}`;
}

/**
 * The B3 time override (§6.2): a `date` plus the hour and minute the user typed → an
 * ISO `timestamp`. Built from the **local** wall clock, for the same reason
 * `localToday` avoids `toISOString()` — the feed reads the row back with
 * `getHours()`, so a naive `${date}T${hh}:${mm}:00Z` would display a time the user
 * never entered wherever the offset is non-zero.
 *
 * `undefined` for anything that is not a real time of day, so the caller can refuse
 * to log rather than silently substituting "now" for an explicit override. `date` is
 * untouched: `timestamp` orders within a day and never moves a row between days
 * (§3.3).
 */
export function timestampAtLocalTime(
  date: string,
  hour: string,
  minute: string,
): string | undefined {
  const h = Number(hour);
  const m = Number(minute);
  // `Number('')` is 0, which `Number.isInteger` accepts — an empty field would
  // otherwise stamp local midnight.
  if (hour.trim().length === 0 || minute.trim().length === 0) return undefined;
  if (!Number.isInteger(h) || !Number.isInteger(m)) return undefined;
  if (h < 0 || h > 23 || m < 0 || m > 59) return undefined;

  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day, h, m).toISOString();
}

/**
 * The device's **local** noon on `date` — the §6.3 backfill pin.
 *
 * A backfilled row is stamped at noon of the day it belongs to, and "noon" is a wall
 * clock, so it is a reading of the device: `src/domain` may not make it (SPEC §2.2 —
 * the timezone is ambient environment), which is why the domain's builders take the
 * stamp as an argument and this edge produces it. `12`/`00` are a real time of day by
 * construction, so `timestampAtLocalTime`'s `undefined` arm is unreachable here; the
 * wrapper exists so its callers need no cast of their own.
 */
export function localNoonOn(date: string): string {
  return timestampAtLocalTime(date, '12', '00') as string;
}

/**
 * Re-stamping an **existing** row from a reopened time reveal (#13): the row's original
 * `timestamp`, plus the `date` and the hour/minute now in the fields → the stamp to
 * store.
 *
 * The original is returned **verbatim** whenever the fields still read the same wall
 * clock it does. That is not a micro-optimisation. `timestampAtLocalTime` builds
 * `new Date(y, m, d, h, min)`, which zeroes seconds and milliseconds, while the fields
 * are seeded from the original at minute precision — so restamping on `timeOpen` alone
 * would silently rewrite a row the user never edited and destroy its sub-minute
 * position against same-minute siblings, under the `(timestamp ASC, id ASC)` total
 * order §7.3 names for exactly that case.
 *
 * `undefined` for a time that is not a real time of day, exactly as
 * `timestampAtLocalTime` does — the caller refuses to save rather than substituting
 * a stamp the user did not type.
 *
 * Lives here, beside `timestampAtLocalTime`, rather than in the screen: it is a
 * decision about a stored fact, and `jest.config.js`'s seams do not reach `app/`.
 */
export function restampedAtLocalTime(
  original: string,
  date: string,
  hour: string,
  minute: string,
): string | undefined {
  const next = timestampAtLocalTime(date, hour, minute);
  if (next == null) return undefined;

  // The original truncated to its own minute. Seconds and milliseconds are offset-
  // independent, so this is the same instant the fields could at best describe.
  const at = new Date(original);
  const truncated = new Date(
    at.getTime() - at.getSeconds() * 1000 - at.getMilliseconds(),
  ).toISOString();

  return truncated === next ? original : next;
}

/**
 * `crypto.randomUUID` exists on web and on modern Hermes builds but not everywhere, so
 * the fallback is a real path, not a theoretical one.
 */
export function newId(): string {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === 'function') return webCrypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * The device's UTC offset in minutes, **east-positive**: KST is `+540`, the same sign
 * ISO-8601 writes as `+09:00`.
 *
 * `Date#getTimezoneOffset()` has the **opposite** sign (`-540` in KST), so the flip
 * happens here, once, at the only place that reads it. ADR-0005 and the
 * `utc_offset_minutes` column comment both pin the convention down because getting
 * the sign backwards is precisely why #31 is open — and the value is unrecoverable
 * once the row is written (`docs/SPEC.md:841–845`), so there is no later pass that
 * could correct it.
 *
 * Read at call time rather than cached: a device crossing a timezone (or a DST
 * boundary) mid-session must stamp the offset the write actually happened in.
 *
 * Lives here with the other readings of the device rather than in `SupabaseRepository`
 * so that class can be constructed without one — the seam
 * `src/__tests__/architecture.test.ts`'s docblock describes, and what lets the live
 * round-trip suite inject a fixed offset and stay deterministic. So the repository
 * takes this value as a constructor argument instead of calling it. 그 값을 넘기는
 * 호출자는 `src/context/RepositoryContext.tsx` 다 (#51).
 */
export function deviceUtcOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

/** The device's IANA time zone name, e.g. 'Asia/Seoul'. */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}
