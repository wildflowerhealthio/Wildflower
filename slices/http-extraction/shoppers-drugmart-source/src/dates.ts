import { CopiedName } from '@wildflowerhealthio/decode-diagnostics'
import { Array as Arr, DateTime, Duration, Match, Option, Schema } from 'effect'

const decodeDateTime = Schema.decodeUnknownOption(Schema.DateTimeUtc)

/**
 * True iff `value` decodes as a FHIR R4 date-time (so it can ride a wire slot).
 * A date-only string (`YYYY-MM-DD`, which the portal uses for fill/dispense
 * dates) decodes as midnight UTC, so it passes; a malformed one does not, and
 * the caller omits just that slot rather than failing the whole resource decode.
 */
const decodesAsDateTime = (value: string | undefined): value is string =>
  value != null && Option.isSome(decodeDateTime(value))

/** The first of `values` that decodes as a FHIR date-time, else `undefined`. */
const firstDateTime = (...values: Array<string | undefined>): string | undefined =>
  values.find(decodesAsDateTime)

/** `value` as the instant it decodes to (see {@link decodesAsDateTime}), else `None`. */
const dateTimeOf = (value: string | undefined): Option.Option<DateTime.Utc> =>
  value == null ? Option.none() : decodeDateTime(value)

/** The days from `earlier` to `later`, rounded to whole days; negative when `later` is before `earlier`. */
const wholeDaysBetween = (earlier: DateTime.DateTime, later: DateTime.DateTime): number =>
  Math.round(DateTime.distance(earlier, later) / Duration.toMillis(Duration.days(1)))

/** The code words a date is counted under by how it is written ({@link dateSpellingOf}). */
const DateSpelling = {
  /** `2026-10-02`, which {@link decodesAsDateTime} reads as midnight UTC. */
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

/** Whether `instant` is midnight in UTC, as a date alone reads. */
const isMidnightInUtc = (instant: DateTime.Utc): boolean =>
  instant.epochMillis % Duration.toMillis(Duration.days(1)) === 0

/** The furthest a clock in Canada is behind UTC: Pacific standard time. */
const FURTHEST_BEHIND_UTC = Duration.hours(8)

/**
 * The calendar days `instant` can be, as `2026-10-02`: midnight in UTC is a
 * date alone, and is its own day; a time of day is its day in UTC or, where
 * a clock in Canada still reads the day before, that one.
 */
const daysItCanBe = (instant: DateTime.Utc): readonly string[] =>
  isMidnightInUtc(instant)
    ? [DateTime.formatIsoDate(instant)]
    : [
        DateTime.formatIsoDate(instant),
        DateTime.formatIsoDate(DateTime.subtractDuration(instant, FURTHEST_BEHIND_UTC)),
      ]

/** Whether `left` and `right` can be one calendar day ({@link daysItCanBe}). */
const canBeOneDay = (left: DateTime.Utc, right: DateTime.Utc): boolean =>
  Arr.intersection(daysItCanBe(left), daysItCanBe(right)).length > 0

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
  canBeOneDay,
  DateSpelling,
  dateSpellingOf,
  dateTimeOf,
  decodesAsDateTime,
  firstDateTime,
  statedDatesOf,
  wholeDaysBetween,
}
