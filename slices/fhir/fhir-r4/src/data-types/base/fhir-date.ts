import type { Brand } from 'effect'
import { DateTime, Option } from 'effect'

/*
 * FHIR R4 `date`, and the span one covers. This module and
 * `fhir-date-time.ts` hold the rules apart from any schema: they load
 * `DateTime` and `Option` only, so `human-name-display.ts` (loaded through
 * `@wildflowerhealthio/fhir-r4/patient-minimal` by pages with a script
 * budget) reads a date by the same rule every other reader does. The schemas
 * are `primitives.ts`'s `DateSchema` and `DateTimeSchema`.
 */

/**
 * A decoded FHIR `date`: the wire string itself, `YYYY`, `YYYY-MM` or
 * `YYYY-MM-DD`, with no time or zone. It keeps its precision and re-encodes
 * byte for byte.
 */
type Type = string & Brand.Brand<'FhirDate'>

/** How much of the calendar a FHIR `date` states: a whole year, a month, or one day. */
type Precision = 'year' | 'month' | 'day'

/** The FHIR R4 `date` regex, anchored. Like the spec's, it lets `2026-02-30` through; {@link is} does not. */
const PATTERN =
  /^([0-9]([0-9]([0-9][1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2][0-9]|3[0-1]))?)?$/

/**
 * The first day `date` covers, as calendar parts: `2026-03` is 1 March 2026.
 * `date` matches {@link PATTERN}, so each part is a number.
 */
const firstDayOf = (date: string): { year: number; month: number; day: number } => ({
  year: Number(date.slice(0, 4)),
  month: date.length > 'YYYY'.length ? Number(date.slice(5, 7)) : 1,
  day: date.length > 'YYYY-MM'.length ? Number(date.slice(8, 10)) : 1,
})

/** Whether `date`, which matches {@link PATTERN}, names a day the calendar has (`2026-02-30` does not). */
const isOnTheCalendar = (date: string): boolean => {
  const firstDay = firstDayOf(date)
  return DateTime.make(firstDay).pipe(
    Option.exists((made) => DateTime.getPartUtc(made, 'day') === firstDay.day)
  )
}

/** Whether `text` is a FHIR `date`: it matches {@link PATTERN} and names a day the calendar has. */
const is = (text: string): text is Type => PATTERN.test(text) && isOnTheCalendar(text)

/** The precision `date` was written at: `2026` a year, `2026-03` a month, `2026-03-31` a day. */
const precisionOf = (date: Type): Precision => {
  if (date.length === 'YYYY'.length) return 'year'
  if (date.length === 'YYYY-MM'.length) return 'month'
  return 'day'
}

/**
 * Whether some day is in both `first` and `second`: they are equal, or one is
 * a year or month the other falls in (`2026` and `2026-03-31`).
 */
const haveDayInCommon = (first: Type, second: Type): boolean =>
  first.startsWith(second) || second.startsWith(first)

/** Midnight in `timeZone` on the first day `date` covers. */
const firstMidnightIn = (timeZone: DateTime.TimeZone, date: Type): DateTime.Zoned =>
  DateTime.unsafeMakeZoned(firstDayOf(date), { timeZone, adjustForTimeZone: true })

/**
 * The first instant `date` covers in `timeZone`: `2026-03` in a zone four
 * hours behind UTC starts at `2026-03-01T04:00:00Z`.
 *
 * @remarks
 * A `date` states no zone, so the caller says whose calendar it is read on:
 * the viewer's, for what is shown to someone. This and {@link endIn} are the
 * one rule for the span a `date` covers.
 */
const startIn = (timeZone: DateTime.TimeZone, date: Type): DateTime.Utc =>
  DateTime.toUtc(firstMidnightIn(timeZone, date))

/**
 * The last millisecond `date` covers in `timeZone`: the end of its day, month
 * or year there. See {@link startIn}.
 */
const endIn = (timeZone: DateTime.TimeZone, date: Type): DateTime.Utc =>
  DateTime.toUtc(DateTime.endOf(firstMidnightIn(timeZone, date), precisionOf(date)))

export { PATTERN, endIn, haveDayInCommon, is, precisionOf, startIn }
export type { Precision, Type }
