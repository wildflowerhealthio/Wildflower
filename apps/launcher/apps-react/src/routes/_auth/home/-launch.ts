import { launchSetUpApp, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Either } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'
import { type LaunchProblem, makeLaunchProblem } from './-launch-error.ts'

/**
 * What {@link launchApp} needs to launch an app and follow the result.
 *
 * - `runAuthed`: runs `$set-context` with the Owner's bearer attached.
 * - `navigate`: moves the tab to the URL that opens the app. Injected so a
 *   test can observe it.
 */
interface LaunchContext {
  readonly runAuthed: RunAuthed
  readonly navigate: (url: string) => void
}

/**
 * Launches `setUpApp` through `$set-context` and navigates to the URL that
 * opens it. A failure is not thrown: it is answered as the problem to show,
 * and nothing navigates. Answers `right` once the page is navigating.
 */
const launchApp = async (
  { runAuthed, navigate }: LaunchContext,
  setUpApp: SetUpApp
): Promise<Either.Either<void, LaunchProblem>> => {
  try {
    navigate(await runAuthed(launchSetUpApp(setUpApp)))
    return Either.void
  } catch (failure: unknown) {
    return Either.left(makeLaunchProblem(setUpApp.name, failure))
  }
}

export { launchApp }
export type { LaunchContext }
