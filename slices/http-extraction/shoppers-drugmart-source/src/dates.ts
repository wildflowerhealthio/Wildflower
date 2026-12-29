import { CopiedName } from '@wildflowerhealthio/decode-diagnostics'
import { FhirDateTime } from '@wildflowerhealthio/fhir-r4/data-types'
import { Array as Arr, DateTime, Duration, Match, Option } from 'effect'

/**
 * True iff `value` decodes as a FHIR R4 `dateTime` (so it can ride a wire slot).
 * A date alone (`YYYY-MM-DD`, which the portal uses for fill/dispense dates)
 * is one, and stays a date alone; a malformed value is not, and the caller
 * omits just that slot rather than failing the whole resource decode.
 */
const decodesAsDateTime = (value: string | undefined): value is string =>
  value != null && Option.isSome(FhirDateTime.tryFromWire(value))

/** The first of `values` that decodes as a FHIR `dateTime`, else `undefined`. */
const firstDateTime = (...values: Array<string | undefined>): string | undefined =>
  values.find(decodesAsDateTime)

/** UTC, which has every day 24 hours long: the zone two dates are counted apart in. */
const UTC = DateTime.zoneMakeOffset(0)

/** The instant `dateTime` starts at: its own, or the start of a date alone in UTC. */
const startInUtc = (dateTime: FhirDateTime.Type): DateTime.Utc =>
  FhirDateTime.startIn(UTC, dateTime)

/**
 * The instant `value` starts at: its own when it states a time, the start of
 * its day, month or year in UTC when it is a date alone, so two dates alone
 * are whole days apart. `None` when it is no `dateTime`
 * (see {@link decodesAsDateTime}).
 */
const startOfDateTime = (value: string | undefined): Option.Option<DateTime.Utc> =>
  Option.fromNullable(value).pipe(Option.flatMap(FhirDateTime.tryFromWire), Option.map(startInUtc))

/** The days from `earlier` to `later`, rounded to whole days; negative when `later` is before `earlier`. */
const wholeDaysBetween = (earlier: DateTime.DateTime, later: DateTime.DateTime): number =>
  Math.round(DateTime.distance(earlier, later) / Duration.toMillis(Duration.days(1)))

/** The code words a date is counted under by how it is written ({@link dateSpellingOf}). */
const DateSpelling = {
  /** `2026-10-02`, which stays a date alone. */
  DateAlone: 'date alone',
  /** `2026-10-02T00:00:00Z`. */
  InstantInUtc: 'instant in UTC',
  /** `2026-10-02T09:15:00-04:00`. */
  InstantWithAnOffset: 'instant with an offset',
  /**
   * `2026-10-02T09:15:00`, which {@link decodesAsDateTime} reads as if in
   * UTC, so a time near midnight can land on another day.
   */
  DateAndTimeWithNoZone: 'date and time with no zone',
} as const

/** The dates `values` state: an absent or blank one states none. */
const statedDatesOf = (values: readonly (string | null | undefined)[]): readonly string[] =>
  Arr.filterMap(values, (value) =>
    Option.filter(Option.fromNullable(value), (written) => written.trim() !== '')
  )

/**
 * The day `dateTime` names, as `2026-10-02`: a date alone is its own, and a
 * time of day is on the day it reads at the offset it was written with.
 *
 * @remarks
 * A time written in UTC, or with no zone, says nothing of the clock it was
 * read on, so it names its day in UTC: an evening in Canada written that way
 * names the day after.
 */
const dayNamedBy = (dateTime: FhirDateTime.Type): string =>
  DateTime.isDateTime(dateTime) ? DateTime.formatIsoDate(dateTime) : dateTime

/** A calendar date alone. */
const DATE_ALONE = /^\d{4}-\d{2}-\d{2}$/

/** A date and a time of day at the start of a string, seconds and their fraction optional. */
const LEADING_DATE_AND_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?/

/** What follows the time in an instant in UTC: an upper-case `Z`, the only one that decodes. */
const UTC_ZONE = /^Z$/

/** What follows the time in an instant with an offset: `+05:30`, `-0400`. */
const OFFSET_ZONE = /^[+-]\d{2}:?\d{2}$/

/**
 * How `value` is written, as the code word ({@link DateSpelling}) a
 * decode diagnostic answer counts it under, or `CopiedName.OTHER`; never the date
 * itself. A value counts under a spelling only if it also decodes
 * ({@link decodesAsDateTime}), so one shaped right that is no day
 * (`2026-13-45`) is `other`, as the decode leaves it out.
 */
const dateSpellingOf = (value: string): string => {
  const zone = value.replace(LEADING_DATE_AND_TIME, '')
  return Match.value({
    value,
    decodes: decodesAsDateTime(value),
    hasTime: zone !== value,
    zone,
  }).pipe(
    Match.when({ decodes: false }, () => CopiedName.OTHER),
    Match.when({ value: (written) => DATE_ALONE.test(written) }, () => DateSpelling.DateAlone),
    Match.when({ hasTime: true, zone: '' }, () => DateSpelling.DateAndTimeWithNoZone),
    Match.when(
      { hasTime: true, zone: (rest) => UTC_ZONE.test(rest) },
      () => DateSpelling.InstantInUtc
    ),
    Match.when(
      { hasTime: true, zone: (rest) => OFFSET_ZONE.test(rest) },
      () => DateSpelling.InstantWithAnOffset
    ),
    Match.orElse(() => CopiedName.OTHER)
  )
}

export {
  DateSpelling,
  dateSpellingOf,
  dayNamedBy,
  decodesAsDateTime,
  firstDateTime,
  startInUtc,
  startOfDateTime,
  statedDatesOf,
  wholeDaysBetween,
}
