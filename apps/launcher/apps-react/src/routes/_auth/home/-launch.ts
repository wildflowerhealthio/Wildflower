import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { launchCatalogApp } from '@wildflowerhealthio/apps-core-js'
import { Either, Option } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'
import { type LaunchProblem, makeLaunchProblem } from './-launch-error.ts'

/** A catalog app the launcher can open: its entry gives a launch URL. */
interface LaunchableApp {
  readonly app: AppCatalog.App
  readonly launchUrl: string
}

/** `app` as one the launcher can open, if its entry gives a launch URL. */
const launchableAppOf = (app: AppCatalog.App): Option.Option<LaunchableApp> =>
  Option.fromNullable(app.launchUrl).pipe(Option.map((launchUrl) => ({ app, launchUrl })))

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
 * Launches `launchableApp` through `$set-context` and navigates to the URL
 * that opens it. A failure is not thrown: it is answered as the problem to
 * show, and nothing navigates. Answers `right` once the page is navigating.
 */
const launchApp = async (
  { runAuthed, navigate }: LaunchContext,
  { app, launchUrl }: LaunchableApp
): Promise<Either.Either<void, LaunchProblem>> => {
  try {
    navigate(await runAuthed(launchCatalogApp({ appId: app.id, launchUrl })))
    return Either.void
  } catch (failure: unknown) {
    return Either.left(makeLaunchProblem(app.name, failure))
  }
}

export { launchableAppOf, launchApp }
export type { LaunchableApp, LaunchContext }
