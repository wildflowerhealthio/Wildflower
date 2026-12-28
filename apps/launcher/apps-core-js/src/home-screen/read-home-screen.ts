/**
 * Reading the home screen the signed-in server keeps, by the search the
 * App State page gives: `GET /Basic?code=<system>|home-screen&subject=<FHIR base>/Person/owner`.
 */

import { Array, Effect, Option, Order, type ParseResult } from 'effect'

import { HomeScreenHttpApiClient } from '../clients/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import {
  homeScreenSearchOf,
  type StoredHomeScreen,
  storedHomeScreenOf,
} from './home-screen-resource.ts'

type SearchHomeScreen = (typeof HomeScreenHttpApiClient.Service)['home-screen']['SearchHomeScreen']

/** Stored home screens in a fixed order: by resource id. */
const byId = Order.mapInput(Order.string, ({ id }: StoredHomeScreen) => id)

/**
 * The home screen the server keeps, or `None` before the launcher's first
 * write. Should the server ever hold more than one (two first runs at once
 * on a server that ignores `If-None-Exist`), the one with the lowest id is
 * the home screen, on every device and every read, and the others are
 * logged and left alone: the server's ids are random, and a search says
 * nothing of which was made first.
 *
 * Fails when the search fails, or answers a resource that is not a stored
 * `Basic`; a home screen whose text does not decode is answered, its reason
 * kept.
 */
const readHomeScreen: Effect.Effect<
  Option.Option<StoredHomeScreen>,
  Effect.Effect.Error<ReturnType<SearchHomeScreen>> | ParseResult.ParseError,
  HomeScreenHttpApiClient | SignedInFhirBase
> = Effect.gen(function* () {
  const fhirBaseUrl = yield* signedInFhirBaseUrl
  const client = yield* HomeScreenHttpApiClient
  const { entry } = yield* client['home-screen'].SearchHomeScreen({
    urlParams: homeScreenSearchOf(fhirBaseUrl),
  })
  const storedHomeScreens = yield* Effect.forEach(
    Array.filter(entry, ({ search }) => (search?.mode ?? 'match') === 'match'),
    ({ resource }) => storedHomeScreenOf(resource)
  )
  const [homeScreen, ...others] = Array.sort(storedHomeScreens, byId)
  if (Array.isNonEmptyReadonlyArray(others)) {
    yield* Effect.logWarning(
      `The server holds ${storedHomeScreens.length} home screens; showing ${homeScreen?.id ?? ''}, leaving ${others.map(({ id }) => id).join(', ')}`
    )
  }
  return Option.fromNullable(homeScreen)
})

export { readHomeScreen }
