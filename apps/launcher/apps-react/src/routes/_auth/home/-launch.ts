import { launchSetUpApp, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'

import type { PickableLaunchPatient } from '../../../launch-patient/picked-launch-patient.ts'
import type { RunAuthed } from '../../../router-context.ts'
import { type LaunchProblem, makeLaunchProblem } from './-launch-error.ts'

/**
 * What {@link launchApp} needs to launch an app and follow the result.
 *
 * - `runAuthed`: runs `$set-context` with the Owner's bearer attached.
 * - `launchPatient`: who the app is opened for, the tab's pick
 *   (`usePickedLaunchPatient`), or none.
 * - `navigate`: moves the tab to the URL that opens the app. Injected so a
 *   test can observe it.
 */
interface LaunchContext {
  readonly runAuthed: RunAuthed
  readonly launchPatient: Option.Option<PickableLaunchPatient>
  readonly navigate: (url: string) => void
}

/**
 * Launches `setUpApp` through `$set-context`, for `launchPatient` or for
 * none, and navigates to the URL that opens it. A failure is not thrown: it
 * is answered as the problem to show, and nothing navigates. Answers
 * `right` once the page is navigating.
 */
const launchApp = async (
  { runAuthed, launchPatient, navigate }: LaunchContext,
  setUpApp: SetUpApp
): Promise<Either.Either<void, LaunchProblem>> => {
  try {
    navigate(
      await runAuthed(
        launchSetUpApp(
          Option.map(launchPatient, ({ id }) => id),
          setUpApp
        )
      )
    )
    return Either.void
  } catch (failure: unknown) {
    return Either.left(makeLaunchProblem(setUpApp.name, failure))
  }
}

export { launchApp }
export type { LaunchContext }
