import { Array as Arr, DateTime, Match, Option } from 'effect'

/** A time of day on a wall clock: `{ hours: 20, minutes: 0 }` is 20:00. */
type TimeOfDay = Pick<DateTime.DateTime.Parts, 'hours' | 'minutes'>

/** A night starts at 20:00 on the wall clock, on the day before the day it is the night of. */
const NIGHT_STARTS_AT: TimeOfDay = { hours: 20, minutes: 0 }

/** A night ends at 12:00 on the wall clock, on the day it is the night of; that day's daytime starts then. */
const NIGHT_ENDS_AT: TimeOfDay = { hours: 12, minutes: 0 }

/** A stretch of time, its end after its start. */
interface Interval {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

/**
 * Which of a day's two windows: its night, from {@link NIGHT_STARTS_AT} the
 * day before to {@link NIGHT_ENDS_AT} on it, or its daytime, from
 * {@link NIGHT_ENDS_AT} to {@link NIGHT_STARTS_AT} on it.
 */
type Part = 'night' | 'daytime'

/**
 * One window of a day's sleep: from its start, included, to its end, not
 * included. The windows of all days follow one another with no gap and no
 * overlap, so every instant is in exactly one.
 *
 * @remarks
 * Its edges are wall-clock times in a zone and its length is real elapsed
 * time, so on the days the clocks change a night is an hour shorter or longer:
 * 15 or 17 hours in New York, not 16.
 */
interface Type extends Interval {
  /** The local date the window is of, as `2026-12-26`. */
  readonly day: string
  readonly part: Part
}

const minuteOfDayOf = ({ hours, minutes }: TimeOfDay): number => hours * 60 + minutes

/** A local date with no zone, as midnight UTC on it, so a day is added without reading a clock. */
type CalendarDate = DateTime.Utc

const dateAfter = (date: CalendarDate): CalendarDate => DateTime.add(date, { days: 1 })

const dateBefore = (date: CalendarDate): CalendarDate => DateTime.subtract(date, { days: 1 })

/**
 * The instant `zone`'s wall clock reads a time on a date, each worked out
 * once: reading a zone's clock is slow, and a record holds years of nights,
 * each edge shared by two windows.
 */
const wallClockIn = (
  zone: DateTime.TimeZone
): ((date: CalendarDate, time: TimeOfDay) => DateTime.Utc) => {
  const instantsByDateAndTime = new Map<string, DateTime.Utc>()
  return (date, time) => {
    const key = `${DateTime.toEpochMillis(date)}/${minuteOfDayOf(time)}`
    const known = instantsByDateAndTime.get(key)
    if (known !== undefined) return known
    const { year, month, day } = DateTime.toPartsUtc(date)
    const instant = DateTime.toUtc(
      DateTime.unsafeMakeZoned(
        { year, month, day, ...time },
        { timeZone: zone, adjustForTimeZone: true }
      )
    )
    instantsByDateAndTime.set(key, instant)
    return instant
  }
}

/** A zone's windows: the one an instant is in, and the one after a window. */
interface WindowsIn {
  readonly containing: (instant: DateTime.Utc) => Type
  readonly following: (window: Type) => Type
}

const windowsIn = (zone: DateTime.TimeZone): WindowsIn => {
  const instantAt = wallClockIn(zone)
  const nightOf = (date: CalendarDate): Type => ({
    day: DateTime.formatIsoDateUtc(date),
    part: 'night',
    start: instantAt(dateBefore(date), NIGHT_STARTS_AT),
    end: instantAt(date, NIGHT_ENDS_AT),
  })
  const daytimeOf = (date: CalendarDate): Type => ({
    day: DateTime.formatIsoDateUtc(date),
    part: 'daytime',
    start: instantAt(date, NIGHT_ENDS_AT),
    end: instantAt(date, NIGHT_STARTS_AT),
  })
  return {
    containing: (instant) => {
      const { year, month, day, hours, minutes } = DateTime.toParts(DateTime.setZone(instant, zone))
      const date: CalendarDate = DateTime.unsafeMake({ year, month, day })
      return Match.value(minuteOfDayOf({ hours, minutes })).pipe(
        Match.when(
          (minuteOfDay) => minuteOfDay >= minuteOfDayOf(NIGHT_STARTS_AT),
          () => nightOf(dateAfter(date))
        ),
        Match.when(
          (minuteOfDay) => minuteOfDay < minuteOfDayOf(NIGHT_ENDS_AT),
          () => nightOf(date)
        ),
        Match.orElse(() => daytimeOf(date))
      )
    },
    following: (window) => {
      const date: CalendarDate = DateTime.unsafeMake(window.day)
      return Match.value(window.part).pipe(
        Match.when('night', () => daytimeOf(date)),
        Match.when('daytime', () => nightOf(dateAfter(date))),
        Match.exhaustive
      )
    },
  }
}

/**
 * The window an instant is in, its day and edges read off `zone`'s wall
 * clock: from {@link NIGHT_STARTS_AT} on, the night of the next day; before
 * {@link NIGHT_ENDS_AT}, the night of the same day; between them, the
 * daytime of the same day. The one place an instant is given its window.
 */
const containing = (zone: DateTime.TimeZone): WindowsIn['containing'] => windowsIn(zone).containing

/**
 * The window that begins where a window in `zone` ends: a night's daytime,
 * or the night of the day after a daytime.
 */
const following = (zone: DateTime.TimeZone): WindowsIn['following'] => windowsIn(zone).following

/** Part of an interval: what of it lies within one window. */
interface WithinWindow {
  readonly window: Type
  readonly within: Interval
}

/**
 * `interval` cut at the edges of the windows in `zone` it shares time with,
 * earliest first: one part for each window, none empty.
 */
const split = (zone: DateTime.TimeZone): ((interval: Interval) => ReadonlyArray<WithinWindow>) => {
  const windows = windowsIn(zone)
  return ({ start, end }) =>
    Arr.unfold(Option.some(windows.containing(start)), (current) =>
      Option.map(current, (window) => [
        {
          window,
          within: { start: DateTime.max(start, window.start), end: DateTime.min(end, window.end) },
        },
        DateTime.lessThan(window.end, end) ? Option.some(windows.following(window)) : Option.none(),
      ])
    )
}

export { containing, following, NIGHT_ENDS_AT, NIGHT_STARTS_AT, split }
export type { Interval, Part, TimeOfDay, Type, WithinWindow }
