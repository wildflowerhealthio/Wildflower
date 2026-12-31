import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  type CatalogReading,
  findListedApp,
  HomeScreen,
  HomeScreenText,
} from '@wildflowerhealthio/apps-core-js'
import { Either, Match, Option } from 'effect'
import { useEffect, useRef, type JSX } from 'react'

import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import {
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import { useRunAuthed } from '../../../router-context.ts'
import { type LaunchProblem, NOT_ON_HOME_SCREEN, rememberLaunchProblem } from './-launch-error.ts'
import { launchApp, launchableAppOf, type LaunchContext } from './-launch.ts'

/**
 * Opens the home-screen entry whose key is `id` on arrival, then gets out of
 * the way: the tab moves to the app or the bookmark's page, or back to the
 * home screen when the launch failed (its problem kept in this page's
 * memory, the entry's key in `?launchError`).
 *
 * A tile links here, so a tab the browser opens by itself (right-click →
 * "Open in new tab") still launches. Such a tab starts with no bearer, so the
 * `_auth` gate signs it in first and returns here.
 */
function LaunchScreen({
  id,
  launch,
  goHome,
}: {
  readonly id: string
  readonly launch: (entryKey: string) => Promise<Either.Either<void, LaunchProblem>>
  readonly goHome: (problem: LaunchProblem) => void
}): JSX.Element {
  // Launch once: a re-render (or StrictMode's double effect) must not mint a
  // second launch.
  const launched = useRef(false)
  useEffect(() => {
    if (launched.current) return
    launched.current = true
    void launch(id).then((result) => {
      if (Either.isLeft(result)) goHome(result.left)
    })
  }, [id, launch, goHome])
  return <p className="text-body-2">Opening the app…</p>
}

/** What a launch of a home-screen entry looks it up in. */
interface HomeScreenAsRead {
  /** The home screen, when the server keeps one this launcher can read. */
  readonly homeScreen: Option.Option<HomeScreen.Type>
  readonly catalogReadings: readonly CatalogReading[]
}

/**
 * Opens the entry found by `entryKey` on the home screen: a bookmark's page, with no
 * server call, or a listed catalog app through `$set-context`. An entry
 * that isn't there, or a catalog app no catalog lists or with no launch URL,
 * goes home saying so.
 */
const openEntry = (
  context: LaunchContext,
  { homeScreen, catalogReadings }: HomeScreenAsRead,
  entryKey: string
): Promise<Either.Either<void, LaunchProblem>> =>
  Option.flatMap(homeScreen, (shown) => HomeScreen.findEntry(shown, entryKey)).pipe(
    Option.flatMap((entry) =>
      Match.value(entry).pipe(
        Match.when({ type: 'bookmark' }, ({ url }) =>
          Option.some(
            Promise.resolve().then(() => {
              context.navigate(url)
              return Either.void
            })
          )
        ),
        Match.when({ type: 'catalog-app' }, (catalogApp) =>
          findListedApp(catalogReadings, catalogApp).pipe(
            Option.flatMap(launchableAppOf),
            Option.map((launchableApp) => launchApp(context, launchableApp))
          )
        ),
        Match.exhaustive
      )
    ),
    Option.getOrElse(() => Promise.resolve(Either.left(NOT_ON_HOME_SCREEN)))
  )

function LaunchRoute(): JSX.Element {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const runAuthed = useRunAuthed()
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { data: catalogReadings } = useSuspenseQuery(
    catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES)
  )
  const context: LaunchContext = {
    runAuthed,
    // Replace, so Back from the app skips this transient page.
    navigate: (url) => {
      window.location.replace(url)
    },
  }
  const homeScreen = Option.flatMap(storedHomeScreen, ({ text }) =>
    HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
  )
  return (
    <LaunchScreen
      id={id}
      launch={(entryKey) => openEntry(context, { homeScreen, catalogReadings }, entryKey)}
      goHome={(problem) => {
        rememberLaunchProblem(queryClient, id, problem)
        void navigate({ to: '/home', search: { launchError: id }, replace: true })
      }}
    />
  )
}

const Route = createFileRoute('/_auth/home/launch/$id')({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.query({
        ...homeScreenQueryOptions(context.runAuthed),
        staleTime: 'static',
      }),
      context.queryClient.query({
        ...catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES),
        staleTime: 'static',
      }),
    ]),
  component: LaunchRoute,
})

export { LaunchScreen, openEntry, Route }
