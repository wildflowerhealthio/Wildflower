import { DateTime, Duration, Option } from 'effect'

/*
 * The span a FHIR partial date covers, apart from any schema: this module
 * imports no schema and registers no datatype, so `human-name-display.ts`
 * (loaded through `@wildflowerhealthio/fhir-r4/patient-minimal` without the
 * FHIR datatype registry) reads a partial date by the same rule `Period`
 * decodes one.
 */

/** A FHIR `date` / partial `dateTime`: a year, a year-month, or a full date. */
const PARTIAL_DATE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/u

/** The span a partial date covers: a day, a month, or a year. */
const precisionOf = (
  month: string | undefined,
  day: string | undefined
): Partial<DateTime.DateTime.PartsForMath> => {
  if (day !== undefined) return { days: 1 }
  if (month !== undefined) return { months: 1 }
  return { years: 1 }
}

/**
 * The last millisecond a partial date covers, in UTC, or `None` when `text` is
 * not a partial date.
 *
 * @param text - A year (`2026`), a year-month (`2026-03`), or a date
 *   (`2026-03-31`)
 * @returns The start of the next year, month or day in UTC, less 1 ms:
 *   `2026-03` → `2026-03-31T23:59:59.999Z`
 *
 * @remarks
 * A FHIR `Period.end` is inclusive to its precision, so this is the instant a
 * date-only end stands for. A partial date carries no zone, so the span is
 * taken in UTC. A partial date that does not parse as a date (`2026-13`) is
 * `None`.
 */
const endOfPartialDate = (text: string): Option.Option<DateTime.Utc> => {
  const partial = PARTIAL_DATE.exec(text)
  if (partial === null) return Option.none()
  const [, year, month, day] = partial
  const start = DateTime.make(`${year}-${month ?? '01'}-${day ?? '01'}T00:00:00Z`)
  return Option.map(start, (spanStart) =>
    DateTime.subtract(DateTime.add(spanStart, precisionOf(month, day)), {
      millis: 1,
    })
  )
}

const MILLIS_PER_DAY = Duration.toMillis('1 day')

/** How far ahead of UTC a zone can be: a date there starts this long before it does in UTC. */
const FURTHEST_AHEAD_OF_UTC = Duration.hours(14)

/** How far behind UTC a zone can be: a date there ends this long after it does in UTC. */
const FURTHEST_BEHIND_UTC = Duration.hours(12)

/** Whether `dateTime` is the first instant of a UTC day, as a date alone decodes to. */
const isStartOfUtcDay = (dateTime: DateTime.Utc): boolean =>
  DateTime.toEpochMillis(dateTime) % MILLIS_PER_DAY === 0

/** Whether `dateTime` is the last millisecond of a UTC day, as {@link endOfPartialDate} gives. */
const isEndOfUtcDay = (dateTime: DateTime.Utc): boolean =>
  isStartOfUtcDay(DateTime.add(dateTime, { millis: 1 }))

/** Whether `dateTime` reads as a date alone: the first or last instant of a UTC day. */
const readsAsDateAlone = (dateTime: DateTime.Utc): boolean =>
  isStartOfUtcDay(dateTime) || isEndOfUtcDay(dateTime)

/**
 * Whether `first` is, or may be, on or before `second`: `false` only when it
 * is after it whatever zone a date alone was written in.
 *
 * @remarks
 * FHIR leaves the order of a date and a time within it undetermined, and a
 * date alone states no zone. Decoded, a date alone is the first or last
 * instant of its day in UTC, so a value at either is taken for one. Beside a
 * time, it covers its whole day in any zone; two dates alone, or two times,
 * compare as they are. A time that falls exactly on either instant is given
 * the same room.
 */
const mayBeOnOrBefore = (first: DateTime.Utc, second: DateTime.Utc): boolean => {
  if (readsAsDateAlone(first) === readsAsDateAlone(second)) {
    return DateTime.lessThanOrEqualTo(first, second)
  }
  return readsAsDateAlone(first)
    ? DateTime.lessThanOrEqualTo(
        DateTime.subtractDuration(DateTime.startOf(first, 'day'), FURTHEST_AHEAD_OF_UTC),
        second
      )
    : DateTime.lessThanOrEqualTo(
        first,
        DateTime.addDuration(DateTime.endOf(second, 'day'), FURTHEST_BEHIND_UTC)
      )
}

export { endOfPartialDate, mayBeOnOrBefore }
