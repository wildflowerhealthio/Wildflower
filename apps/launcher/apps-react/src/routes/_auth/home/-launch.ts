import type { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { launchCatalogApp } from '@wildflowerhealthio/apps-core-js'
import { EndpointMissing, SetContext } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Either, Match, Option } from 'effect'

import type { RunAuthed } from '../../../router-context.ts'
import { encodeLaunchError, type LaunchErrorBody } from './-launch-error.ts'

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

/** Why launching the app named `appName` failed with `failure`, as `?launchError` carries it. */
const launchErrorBodyOf = (appName: string, failure: unknown): LaunchErrorBody =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(isInsufficientScopeBody, ({ missingScopes }) => ({
      error: 'InsufficientScope' as const,
      missingScopes,
    })),
    Match.when(Match.instanceOf(SetContext.SetContextRefused), ({ outcomeText }) => ({
      error: 'SetContextRefused' as const,
      appName,
      ...Option.match(outcomeText, {
        onNone: () => ({}),
        onSome: (serverSaid) => ({ serverSaid }),
      }),
    })),
    Match.when(Match.instanceOf(EndpointMissing), () => ({ error: 'ServerTooOld' as const })),
    Match.orElse(() => ({ error: 'LaunchFailed' as const, appName }))
  )

/**
 * Launches `launchableApp` through `$set-context` and navigates to the URL
 * that opens it. A failure is not thrown: it is returned as the encoded
 * `?launchError` body for the caller to reflect into the home route's
 * search, and nothing navigates. Answers `right` once the page is
 * navigating.
 */
const launchApp = async (
  { runAuthed, navigate }: LaunchContext,
  { app, launchUrl }: LaunchableApp
): Promise<Either.Either<void, string>> => {
  try {
    navigate(await runAuthed(launchCatalogApp({ appId: app.id, launchUrl })))
    return Either.void
  } catch (failure: unknown) {
    return Either.left(encodeLaunchError(launchErrorBodyOf(app.name, failure)))
  }
}

export { launchableAppOf, launchApp }
export type { LaunchableApp, LaunchContext }
