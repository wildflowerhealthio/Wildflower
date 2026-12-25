import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import {
  FinishedWorkout,
  LiftSettings,
  PhoneSettings,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { Either } from 'effect'

/** What the page is opened with: the names and weights to start from, the finished workouts to write, and where to hand back to. */
interface PageInputs {
  /**
   * The settings in the `PhoneSettings.PARAM` query parameter, with the
   * default names when it holds the weights alone, or `LiftSettings.DEFAULT`
   * when it is missing or not the settings.
   */
  readonly settings: LiftSettings.Type
  /**
   * The finished workouts waiting on the phone, from the
   * `PhoneSettings.WAITING_PARAM` parameter of the fragment; none when it is
   * missing.
   */
  readonly waitingWorkouts: FinishedWorkout.DecodedWaiting
  /** The Pebble phone app's `return_to`, or why the page will not hand off to it. */
  readonly returnTarget: Either.Either<ReturnTarget.Type, ReturnTarget.ForeignReturnTargetError>
}

/**
 * Reads the page's inputs from its URL, as the watchapp's PebbleKit JS
 * (`PhoneSettings.configurationUrl`) and the Pebble phone app (`return_to`)
 * write them. A page opened without `return_to` hands back to the guide's
 * default, `ReturnTarget.DEFAULT`.
 */
const readPageUrl = (url: URL): PageInputs => {
  const settingsJson = url.searchParams.get(PhoneSettings.PARAM)
  const waitingJson = new URLSearchParams(url.hash.slice(1)).get(PhoneSettings.WAITING_PARAM)
  return {
    settings:
      settingsJson === null
        ? LiftSettings.DEFAULT
        : Either.getOrElse(LiftSettings.fromJson(settingsJson), () => LiftSettings.DEFAULT),
    waitingWorkouts:
      waitingJson === null
        ? { waiting: [], undecodable: [] }
        : FinishedWorkout.decodeWaitingJson(waitingJson),
    returnTarget: ReturnTarget.decode(
      url.searchParams.get(ReturnTarget.PARAM) ?? ReturnTarget.DEFAULT
    ),
  }
}

export { readPageUrl, type PageInputs }
