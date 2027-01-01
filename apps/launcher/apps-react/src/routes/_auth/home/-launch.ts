import { launchSetUpApp, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Effect, Either, Option } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'
import { type LaunchProblem, makeLaunchProblem } from './-launch-error.ts'
import { readPickedLaunchPatient } from './-launch-patient.ts'

/**
 * What {@link launchApp} needs to launch an app and follow the result.
 *
 * - `runAuthed`: runs `$set-context` with the Owner's bearer attached, for
 *   the server the tab's pick of a patient is kept for.
 * - `navigate`: moves the tab to the URL that opens the app. Injected so a
 *   test can observe it.
 */
interface LaunchContext {
  readonly runAuthed: RunAuthed
  readonly navigate: (url: string) => void
}

/**
 * Launches `setUpApp` through `$set-context`, for the patient picked in
 * this tab or for none, and navigates to the URL that opens it. The pick is
 * read as the launch starts, so every way in to a launch sends it. A
 * failure is not thrown: it is answered as the problem to show, and nothing
 * navigates. Answers `right` once the page is navigating.
 */
const launchApp = async (
  { runAuthed, navigate }: LaunchContext,
  setUpApp: SetUpApp
): Promise<Either.Either<void, LaunchProblem>> => {
  try {
    navigate(
      await runAuthed(
        readPickedLaunchPatient.pipe(
          Effect.map(Option.map(({ id }) => id)),
          Effect.flatMap((launchPatientId) => launchSetUpApp(launchPatientId, setUpApp))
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
