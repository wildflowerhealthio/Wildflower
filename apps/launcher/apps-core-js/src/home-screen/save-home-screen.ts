/**
 * Saving a change to the home screen: over the version the launcher read,
 * or as the first one when the server holds none. Either way, a home screen
 * changed elsewhere meanwhile is never written over.
 */

import { Data, Effect, Option } from 'effect'

import type { HomeScreenHttpApiClient } from '../clients/index.ts'

import { HomeScreenEndpoints } from '../http-api-definition/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  HomeScreenCreation,
} from './create-home-screen.ts'
import type { StoredHomeScreen } from './home-screen-resource.ts'
import type * as HomeScreen from './home-screen.ts'
import { replaceHomeScreen, type ReplaceHomeScreenFailure } from './replace-home-screen.ts'

/**
 * The home screen changed since the launcher read it (another tab, another
 * device), so the change was not saved: the Owner sees the newer one and
 * makes it again.
 */
class HomeScreenChangedElsewhere extends Data.TaggedError('HomeScreenChangedElsewhere') {}

/**
 * Saves `homeScreen` over `current`, the home screen as the launcher last
 * read it, and answers it as stored. Fails with
 * {@link HomeScreenChangedElsewhere} when the server holds a later version
 * than `current`, or holds one when `current` is none.
 */
const saveHomeScreen = (
  current: Option.Option<StoredHomeScreen>,
  homeScreen: HomeScreen.Type
): Effect.Effect<
  StoredHomeScreen,
  | HomeScreenChangedElsewhere
  | CreateHomeScreenFailure
  | Exclude<ReplaceHomeScreenFailure, HomeScreenEndpoints.VersionChanged>,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Option.match(current, {
    onNone: () =>
      createHomeScreen(homeScreen).pipe(
        Effect.flatMap(
          HomeScreenCreation.$match({
            Created: ({ storedHomeScreen }) => Effect.succeed(storedHomeScreen),
            Found: () => Effect.fail(new HomeScreenChangedElsewhere()),
          })
        )
      ),
    onSome: (storedHomeScreen) =>
      replaceHomeScreen(storedHomeScreen, homeScreen).pipe(
        Effect.catchIf(
          (failure): failure is HomeScreenEndpoints.VersionChanged =>
            failure instanceof HomeScreenEndpoints.VersionChanged,
          () => Effect.fail(new HomeScreenChangedElsewhere())
        )
      ),
  })

export { HomeScreenChangedElsewhere, saveHomeScreen }
