/**
 * The dates and times a DICOM header carries, read into `effect/DateTime`
 * values at the boundary.
 *
 * @remarks
 * This module is the one place the reasoning about DICOM time lives; other
 * sites reference it rather than restate it.
 *
 * DICOM's `DA` (`20240315`) and `TM` (`143022`) value representations are
 * wall-clock text with no offset: PS3.3 C.7.6.1 puts the Study, Series and
 * Instance date/time attributes in the local time of the equipment that
 * produced them. FHIR R4's `dateTime` requires an offset the moment a
 * time-of-day is present, so a `DA`+`TM` pair only becomes the instant FHIR
 * wants against a zone the file cannot supply — the importer's
 * `DicomSettings.timeZone`. A `DA` on its own has no time-of-day, so FHIR's
 * `date` and the date-only form of `dateTime` carry it with no zone.
 *
 * Every function here lands on a `DateTime` rather than handing raw text on,
 * so the string form exists only at this boundary.
 *
 * @packageDocumentation
 */
import { DateTime, Duration, Option } from 'effect'

/** `YYYYMMDD` — DICOM's `DA` value representation. */
const DA = /^(\d{4})(\d{2})(\d{2})$/

/**
 * `HHMM[SS[.FFFFFF]]` — the part of DICOM's `TM` value representation this
 * importer reads. `TM` also permits a bare `HH`; an hour with no minutes names
 * nothing more precise than the date already does, so it is treated as absent
 * rather than as midnight-plus-an-hour.
 */
const TM = /^(\d{2})(\d{2})(?:(\d{2})(?:\.(\d{1,6}))?)?$/

/** A `DA` taken apart, before any zone is applied. */
interface DateParts {
  readonly year: number
  readonly month: number
  readonly day: number
}

/** A `TM` taken apart, before any zone is applied. */
interface TimeParts {
  readonly hours: number
  readonly minutes: number
  readonly seconds: number
  readonly millis: number
}

/**
 * DICOM pads a value to an even length with a trailing space, and some
 * equipment writes `DA` as `YYYY.MM.DD` (the retired ACR-NEMA form). Strip
 * both before matching.
 */
const normalize = (value: string): string => value.trim().replaceAll('.', '')

const dateParts = (da: string | undefined): Option.Option<DateParts> => {
  if (da === undefined) return Option.none()
  const match = DA.exec(normalize(da))
  if (match === null) return Option.none()
  const [, year = '', month = '', day = ''] = match
  return Option.some({ year: Number(year), month: Number(month), day: Number(day) })
}

/**
 * Whether a `TM`'s components name a clock time — `HH` 00–23, `MM` 00–59, `SS`
 * 00–60 (PS3.5 6.2 allows `60` for a leap second). `DateTime.makeZoned` rolls
 * an out-of-range `1275` forward to `13:15` rather than rejecting it, and a
 * header never means that.
 */
const isClockTime = ({ hours, minutes, seconds }: TimeParts): boolean =>
  hours <= 23 && minutes <= 59 && seconds <= 60

const timeParts = (tm: string | undefined): Option.Option<TimeParts> => {
  if (tm === undefined) return Option.none()
  const match = TM.exec(tm.trim())
  if (match === null) return Option.none()
  const [, hours = '', minutes = '', seconds, fraction] = match
  return Option.filter(
    Option.some({
      hours: Number(hours),
      minutes: Number(minutes),
      seconds: seconds === undefined ? 0 : Number(seconds),
      // `FFFFFF` is a fraction of a second written to up to six places, so it
      // is read by its own width — `.5` is 500ms, not 5ms — and truncated to
      // the millisecond, so `23:59:59.9996` stays on the day it was written.
      millis: fraction === undefined ? 0 : Number(fraction.padEnd(3, '0').slice(0, 3)),
    }),
    isClockTime
  )
}

/**
 * Whether `tm` is a `TM` this importer reads as a clock time: `HHMM[SS[.F]]`
 * naming a real one. Any other, beside a date, reads as the date alone.
 */
const readsAsClockTime = (tm: string): boolean => Option.isSome(timeParts(tm))

/**
 * Whether a built date still names the day the header wrote — `DateTime.make`
 * rolls an impossible `20240230` forward to `Mar 1` rather than rejecting it,
 * and a header never means that.
 */
const namesSameDay = (parts: DateParts, built: DateParts): boolean =>
  built.year === parts.year && built.month === parts.month && built.day === parts.day

/**
 * Read a DICOM `DA` as the `YYYY-MM-DD` calendar date FHIR's `date` carries.
 *
 * @param da - The `DA` value (`20240315`)
 * @returns The ISO calendar date, or `None` when the value is absent, is not a
 *   `DA`, or names an impossible date
 *
 * @remarks
 * No zone is applied and none is needed: a calendar date names a day, not an
 * instant, and FHIR's `date` carries it with no offset.
 */
const dicomCalendarDate = (da: string | undefined): Option.Option<string> =>
  Option.flatMap(dateParts(da), (parts) =>
    Option.flatMap(DateTime.make(parts), (date) =>
      namesSameDay(parts, DateTime.toPartsUtc(date))
        ? Option.some(DateTime.formatIsoDate(date))
        : Option.none()
    )
  )

/**
 * Read a DICOM `DA` + `TM` pair as the instant it names in `timeZone`.
 *
 * @param da - The `DA` value (`20240315`)
 * @param tm - The `TM` value (`143022`)
 * @param timeZone - The IANA zone the acquiring equipment's clock was set to
 *   (`America/Toronto`)
 * @returns The UTC instant, or `None` when either value is absent or
 *   malformed, or the date or time is impossible
 *
 * @remarks
 * `None` rather than a failure: a header that omits `StudyTime` is ordinary,
 * and the caller falls back to {@link dicomCalendarDate}.
 */
const dicomInstant = (
  da: string | undefined,
  tm: string | undefined,
  timeZone: DateTime.TimeZone.Named
): Option.Option<DateTime.Utc> =>
  Option.flatMap(dateParts(da), (date) =>
    Option.flatMap(timeParts(tm), (time) =>
      Option.flatMap(
        DateTime.makeZoned({ ...date, ...time }, { timeZone, adjustForTimeZone: true }),
        (zoned) =>
          namesSameDay(date, DateTime.toParts(zoned))
            ? Option.some(DateTime.toUtc(zoned))
            : Option.none()
      )
    )
  )

/**
 * {@link dicomInstant}, or the start of `da`'s day in `timeZone` when `tm` is
 * absent or malformed. For telling which study is newer, never for a record:
 * the file states no such time of day.
 */
const dicomInstantOrStartOfDay = (
  da: string | undefined,
  tm: string | undefined,
  timeZone: DateTime.TimeZone.Named
): Option.Option<DateTime.Utc> =>
  Option.orElse(dicomInstant(da, tm, timeZone), () => dicomInstant(da, '0000', timeZone))

/**
 * `&ZZXX` — DICOM's Timezone Offset From UTC (PS3.3 C.12.1.1.8): a sign, then
 * the offset's hours and minutes.
 */
const UTC_OFFSET = /^([+-])(\d{2})(\d{2})$/

/** The offset a Timezone Offset From UTC states, in milliseconds east of UTC; `None` for one not `&ZZXX`. */
const statedOffsetMillisOf = (offset: string): Option.Option<number> =>
  Option.map(
    Option.fromNullable(UTC_OFFSET.exec(offset.trim())),
    ([, sign, hours, minutes]) =>
      Duration.toMillis(
        Duration.sum(Duration.hours(Number(hours)), Duration.minutes(Number(minutes)))
      ) * (sign === '-' ? -1 : 1)
  )

/** The clock time a study is placed at on its date when its `TM` does not read: midday, clear of any change of offset. */
const MIDDAY = '1200'

/**
 * Whether the offset a file states is the one `timeZone` has at the file's
 * study date and time, or at midday on that date when the time does not
 * read.
 *
 * @returns `None` when the file states no offset, states one not `&ZZXX`, or
 *   its date does not read
 */
const statedOffsetMatchesZone = (
  {
    da,
    tm,
    statedOffset,
  }: {
    /** The study's `DA`. */
    readonly da: string | undefined
    /** The study's `TM`. */
    readonly tm: string | undefined
    /** The file's Timezone Offset From UTC, as it states it. */
    readonly statedOffset: string | undefined
  },
  timeZone: DateTime.TimeZone.Named
): Option.Option<boolean> =>
  Option.flatMap(
    Option.flatMap(Option.fromNullable(statedOffset), statedOffsetMillisOf),
    (statedMillis) =>
      dicomInstant(da, tm, timeZone).pipe(
        Option.orElse(() => dicomInstant(da, MIDDAY, timeZone)),
        Option.map(
          (instant) => DateTime.zonedOffset(DateTime.setZone(instant, timeZone)) === statedMillis
        )
      )
  )

export {
  dicomCalendarDate,
  dicomInstant,
  dicomInstantOrStartOfDay,
  readsAsClockTime,
  statedOffsetMatchesZone,
}
