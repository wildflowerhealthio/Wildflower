import { Derivation, type DerivedObservation } from '@wildflowerhealthio/derivation-core'
import type { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Duration, Option, pipe } from 'effect'

/** The locale every date and time on the pages is written in: day before month, a 24-hour clock. */
const LOCALE = 'en-GB'

/**
 * `hours` as people say them, to the nearest minute: "7 h 12 min", "45 min",
 * "8 h", "0 min".
 */
const hoursAsSaidOf = (hours: number): string => {
  const wholeMinutes = Math.round(Duration.toMinutes(Duration.millis(hours * 3_600_000)))
  const wholeHours = Math.floor(wholeMinutes / 60)
  const minutesPastTheHour = wholeMinutes % 60
  if (wholeHours === 0) return `${String(minutesPastTheHour)} min`
  if (minutesPastTheHour === 0) return `${String(wholeHours)} h`
  return `${String(wholeHours)} h ${String(minutesPastTheHour)} min`
}

/** What a value of hours, the unit `h`, is: its quantity's unit is UCUM's `h`. */
const isHours = (quantity: NonNullable<Observation.Type['valueQuantity']>): boolean =>
  quantity.code === 'h' || quantity.unit === 'h'

/** A quantity as a person reads it; none when it holds no number. */
const quantityTextOf = (
  quantity: NonNullable<Observation.Type['valueQuantity']>
): Option.Option<string> =>
  Option.map(Option.fromNullable(quantity.value), (value) =>
    [
      quantity.comparator,
      isHours(quantity)
        ? `${hoursAsSaidOf(value)} (${String(value)}\u00A0h)`
        : `${String(value)} ${quantity.unit ?? quantity.code ?? ''}`.trim(),
    ]
      .filter((part) => part !== null)
      .join(' ')
  )

/**
 * A derived Observation's value as a person reads it: hours as said beside
 * the stored decimal ("7 h 12 min (7.2 h)", the decimal kept with its unit
 * on one line), any other quantity with its unit, a count as its number;
 * a quantity's comparator first (">= 7 h 12 min (7.2 h)").
 */
const valueTextOf = (observation: DerivedObservation.Stored): string =>
  pipe(
    Option.fromNullable(observation.valueQuantity),
    Option.flatMap(quantityTextOf),
    Option.orElse(() => Option.map(Option.fromNullable(observation.valueInteger), String)),
    Option.getOrElse(() => 'no value')
  )

/**
 * A derived Observation's value in a few characters, for a table of many:
 * hours as said ("7 h 12 min"), a count as its number.
 */
const shortValueTextOf = (observation: DerivedObservation.Stored): string =>
  pipe(
    Option.fromNullable(observation.valueQuantity),
    Option.flatMap((quantity) =>
      Option.map(Option.fromNullable(quantity.value), (value) =>
        isHours(quantity) ? hoursAsSaidOf(value) : `${String(value)} ${quantity.unit ?? ''}`.trim()
      )
    ),
    Option.orElse(() => Option.map(Option.fromNullable(observation.valueInteger), String)),
    Option.getOrElse(() => 'no value')
  )

/** The unit a derived Observation's value is in, for a person: "hours (h)", "a count", "hours (h), compared >=". */
const unitTextOf = (observation: DerivedObservation.Stored): string =>
  pipe(
    Option.fromNullable(observation.valueQuantity),
    Option.map((quantity) =>
      [
        isHours(quantity) ? 'hours (h)' : (quantity.unit ?? quantity.code ?? 'no unit'),
        quantity.comparator === null ? null : `compared ${quantity.comparator}`,
      ]
        .filter((part) => part !== null)
        .join(', ')
    ),
    Option.getOrElse(() => (observation.valueInteger === null ? 'no unit' : 'a count'))
  )

/** A derived Observation's status as a person reads it: "final" or "entered in error". */
const statusTextOf = (observation: DerivedObservation.Stored): string =>
  observation.status === 'entered-in-error' ? 'entered in error' : observation.status

/** What a derived Observation is of, for a person: its code's text, "Night's sleep". */
const valueNameOf = (observation: Pick<DerivedObservation.Stored, 'code'>): string =>
  observation.code.text ??
  observation.code.coding.find(({ display }) => display !== null)?.display ??
  observation.code.coding.find(({ code }) => code !== null)?.code ??
  'A value'

/**
 * How an instant is written: to the minute, to the second, or to the minute
 * with its year, where no heading on the page gives the year.
 */
type TimeGrain = 'minute' | 'second' | 'minuteWithYear'

/**
 * An instant in `Derivation.ASSUMED_ZONE` at `grain`: "Fri 25 Dec 23:10",
 * "Fri 25 Dec 23:10:05", "Fri 25 Dec 2026 23:10".
 */
const timeAtGrainTextOf =
  (grain: TimeGrain) =>
  (instant: DateTime.Utc): string => {
    const zoned = DateTime.setZone(instant, Derivation.ASSUMED_ZONE)
    const date = DateTime.format(zoned, {
      locale: LOCALE,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
    const year =
      grain === 'minuteWithYear'
        ? ` ${DateTime.format(zoned, { locale: LOCALE, year: 'numeric' })}`
        : ''
    const time = DateTime.format(zoned, {
      locale: LOCALE,
      hour: '2-digit',
      minute: '2-digit',
      ...(grain === 'second' ? { second: '2-digit' } : {}),
      hourCycle: 'h23',
    })
    return `${date}${year} ${time}`
  }

/** An instant in `Derivation.ASSUMED_ZONE`, as a person reads it: "Fri 25 Dec 23:10". */
const timeTextOf: (instant: DateTime.Utc) => string = timeAtGrainTextOf('minute')

/** An instant with its year, where the page gives none: "Fri 25 Dec 2026 23:10". */
const timeWithYearTextOf: (instant: DateTime.Utc) => string = timeAtGrainTextOf('minuteWithYear')

/** A period in `Derivation.ASSUMED_ZONE` at `grain`: "Fri 25 Dec 23:10 to Sat 26 Dec 06:42". */
const periodAtGrainTextOf =
  (grain: TimeGrain) =>
  (
    period: Pick<NonNullable<Observation.Type['effectivePeriod']>, 'start' | 'end'> | null
  ): string => {
    const textOf = timeAtGrainTextOf(grain)
    const start = Option.fromNullable(period?.start)
    const end = Option.fromNullable(period?.end)
    return pipe(
      Option.all({ start, end }),
      Option.map((both) => `${textOf(both.start)} to ${textOf(both.end)}`),
      Option.orElse(() => Option.map(start, (instant) => `from ${textOf(instant)}, no end`)),
      Option.orElse(() => Option.map(end, (instant) => `until ${textOf(instant)}, no start`)),
      Option.getOrElse(() => 'no time')
    )
  }

/** A period in `Derivation.ASSUMED_ZONE`: "Fri 25 Dec 23:10 to Sat 26 Dec 06:42". */
const periodTextOf = periodAtGrainTextOf('minute')

/** A period to the second, for two that read the same to the minute: "Fri 25 Dec 23:10:05 to …". */
const periodToTheSecondTextOf = periodAtGrainTextOf('second')

/**
 * A period with its years, where the page gives none or two periods' years
 * differ: "Fri 25 Dec 2026 23:10 to …".
 */
const periodWithYearTextOf = periodAtGrainTextOf('minuteWithYear')

/** Noon UTC on `day`, when it is a date written `2026-12-26`; none otherwise, `2026-02-30` too. */
const noonOf = (day: string): Option.Option<DateTime.Utc> =>
  pipe(
    DateTime.make(`${day}T12:00:00Z`),
    Option.map(DateTime.toUtc),
    Option.filter((noon) => DateTime.formatIsoDateUtc(noon) === day)
  )

/** The month of `day`, `2026-12-26`, as `2026-12`. */
const monthOf = (day: string): string => day.slice(0, 7)

/** `day`, `2026-12-26`, written by `options` at its noon in UTC; none when it is no date. */
const formattedDayOf =
  (options: Intl.DateTimeFormatOptions) =>
  (day: string): Option.Option<string> =>
    Option.map(noonOf(day), (noon) => DateTime.formatUtc(noon, { locale: LOCALE, ...options }))

/** A month, `2026-12`, as a person reads it: "December 2026". */
const monthTextOf = (month: string): string =>
  Option.getOrElse(formattedDayOf({ month: 'long', year: 'numeric' })(`${month}-01`), () => month)

/** Whether `day` is a date written `2026-12-26`. */
const isDay = (day: string): boolean => Option.isSome(noonOf(day))

/** A day, `2026-12-26`, in a few characters, for a table of many: "Sat 26 Dec". */
const dayShortTextOf = (day: string): string =>
  Option.getOrElse(
    formattedDayOf({ weekday: 'short', day: 'numeric', month: 'short' })(day),
    () => day
  )

/** A day, `2026-12-26`, as a person reads it: "Saturday, 26 December 2026". */
const dayTextOf = (day: string): string =>
  Option.getOrElse(
    formattedDayOf({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })(day),
    () => day
  )

export {
  dayShortTextOf,
  dayTextOf,
  hoursAsSaidOf,
  isDay,
  monthOf,
  monthTextOf,
  shortValueTextOf,
  periodTextOf,
  periodToTheSecondTextOf,
  periodWithYearTextOf,
  statusTextOf,
  timeTextOf,
  timeWithYearTextOf,
  unitTextOf,
  valueNameOf,
  valueTextOf,
}
