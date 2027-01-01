import type { FinishedWorkout } from '@wildflowerhealthio/watch-lifts-core-js'
import { DateTime } from 'effect'

/** The day a workout started, where the phone is: `Thu, Dec 24`. */
const dayTextOf = ({ startedAt }: FinishedWorkout.Type): string =>
  DateTime.formatLocal(DateTime.unsafeMake(startedAt * 1000), {
    locale: 'en-US',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })

export { dayTextOf }
