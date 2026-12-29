import { DateTime, Duration, Option } from 'effect'

import * as FhirDate from './fhir-date.ts'

/*
 * FHIR R4 `dateTime`, and the rules for reading one as instants. Like
 * `fhir-date.ts`, this module holds no schema: `primitives.ts`'s
 * `DateTimeSchema` decodes with {@link tryFromWire} and encodes with
 * {@link wireOf}.
 */

/**
 * A decoded FHIR `dateTime`, which is what the wire said: a date alone
 * (`2026`, `2026-03`, `2026-03-31`) is the {@link FhirDate.Type} it is, and a
 * date with a time is the instant it names with the offset it was written at
 * (`DateTime.Utc` for `Z`, a fixed-offset `DateTime.Zoned` for `±hh:mm`).
 *
 * @remarks
 * A date alone states no zone, so no decode can say which instants it covers:
 * {@link startIn} and {@link endIn} do, given a zone, and
 * {@link mayBeOnOrBefore} orders two values whatever the zone.
 */
type Type = FhirDate.Type | DateTime.DateTime

const DATE_LENGTH = 'YYYY-MM-DD'.length

// The time half of the FHIR R4 `dateTime` regex, from the `T` on: seconds and
// an offset are both required once a time is stated.
const TIME_AND_OFFSET =
  /^T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?(Z|(\+|-)((0[0-9]|1[0-3]):[0-5][0-9]|14:00))$/

/** The instant a wire `dateTime` with a time names: in UTC when written with `Z`, else at its offset. */
const instantOfWire = (wire: string): Option.Option<DateTime.DateTime> =>
  wire.endsWith('Z') ? DateTime.make(wire) : DateTime.makeZonedFromString(wire)

/**
 * The `dateTime` a wire string states, or `None` when it states none: a date
 * alone stays one, and a date with a time is the instant it names, keeping
 * its offset.
 *
 * @remarks
 * R4 requires seconds and an offset once a time is stated, but not every
 * file or server writes them. A time without them is still read, as a
 * `DateTime.Utc`: at its offset when it states one, else in UTC. Refusing it
 * would lose the resource it is in. A day the calendar does not have
 * (`2026-02-30T09:00:00Z`) is `None`.
 */
const tryFromWire = (wire: string): Option.Option<Type> => {
  if (FhirDate.is(wire)) return Option.some(wire)
  if (!FhirDate.is(wire.slice(0, DATE_LENGTH))) return Option.none()
  return TIME_AND_OFFSET.test(wire.slice(DATE_LENGTH)) ? instantOfWire(wire) : DateTime.make(wire)
}

/**
 * `dateTime` as the wire writes it, at the precision it was decoded with: a
 * date alone byte for byte, an instant with milliseconds and its offset
 * (`2026-03-31T09:00:00.000-04:00`).
 */
const wireOf = (dateTime: Type): string =>
  DateTime.isDateTime(dateTime) ? DateTime.formatIsoOffset(dateTime) : dateTime

/**
 * The first instant `dateTime` covers: an instant is its own, and a date
 * alone starts with its day, month or year in `timeZone`
 * ({@link FhirDate.startIn}).
 */
const startIn = (timeZone: DateTime.TimeZone, dateTime: Type): DateTime.Utc =>
  DateTime.isDateTime(dateTime) ? DateTime.toUtc(dateTime) : FhirDate.startIn(timeZone, dateTime)

/**
 * The last instant `dateTime` covers: an instant is its own, and a date alone
 * runs to the last millisecond of its day, month or year in `timeZone`
 * ({@link FhirDate.endIn}).
 */
const endIn = (timeZone: DateTime.TimeZone, dateTime: Type): DateTime.Utc =>
  DateTime.isDateTime(dateTime) ? DateTime.toUtc(dateTime) : FhirDate.endIn(timeZone, dateTime)

/** How far ahead of UTC a zone can be: a date there starts this long before it does in UTC. */
const FURTHEST_AHEAD_OF_UTC = DateTime.zoneMakeOffset(Duration.toMillis('14 hours'))

/** How far behind UTC a zone can be: a date there ends this long after it does in UTC. */
const FURTHEST_BEHIND_UTC = DateTime.zoneMakeOffset(-Duration.toMillis('12 hours'))

/**
 * Whether `first` is, or may be, on or before `second`: `false` only when
 * `first` starts after `second` ends in every zone a date alone could have
 * been written in.
 *
 * @remarks
 * FHIR leaves the order of a date and a time within it undetermined, and a
 * date alone states no zone. So the two are in order when some zone has
 * `first`'s start on or before `second`'s end, both read in that zone. The
 * zones furthest ahead of and behind UTC decide it: two instants compare as
 * they are, two dates alone compare the same in any zone (`2026-03` may be on
 * or before `2026-03-05`), and a date alone beside an instant covers its whole
 * span in whichever zone brings them closest.
 */
const mayBeOnOrBefore = (first: Type, second: Type): boolean =>
  [FURTHEST_AHEAD_OF_UTC, FURTHEST_BEHIND_UTC].some((timeZone) =>
    DateTime.lessThanOrEqualTo(startIn(timeZone, first), endIn(timeZone, second))
  )

export { endIn, mayBeOnOrBefore, startIn, tryFromWire, wireOf }
export type { Type }
