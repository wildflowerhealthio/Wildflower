import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { HomeScreen, HomeScreenText, type SetUpApp } from '@wildflowerhealthio/apps-core-js'
import { Array, Either, Option } from 'effect'
import { useEffect, useRef, type JSX } from 'react'

import {
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import { useRunAuthed } from '../../../router-context.ts'
import {
  SET_UP_APPS_QUERY_KEY,
  setUpAppsQueryOptions,
  useSetUpApps,
} from '../../../set-up-apps/set-up-apps-query.ts'
import { type LaunchProblem, NOT_ON_HOME_SCREEN, rememberLaunchProblem } from './-launch-error.ts'
import { launchApp, type LaunchContext } from './-launch.ts'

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
  readonly setUpApps: readonly SetUpApp[]
}

/**
 * Opens what `entryKey` finds: a bookmark on the home screen, its page with
 * no server call, or an app set up on the server, through `$set-context`,
 * whether or not the home screen shows it (Settings opens the App Catalog
 * here). A key that finds neither goes home saying so.
 */
const openEntry = (
  context: LaunchContext,
  { homeScreen, setUpApps }: HomeScreenAsRead,
  entryKey: string
): Promise<Either.Either<void, LaunchProblem>> =>
  Option.flatMap(homeScreen, (shown) => HomeScreen.findEntry(shown, entryKey)).pipe(
    Option.filter((entry): entry is HomeScreen.Bookmark => entry.type === 'bookmark'),
    Option.map(({ url }) =>
      Promise.resolve().then(() => {
        context.navigate(url)
        return Either.void
      })
    ),
    Option.orElse(() =>
      Array.findFirst(
        setUpApps,
        ({ softwareId }) => HomeScreen.appKeyOf(softwareId) === entryKey
      ).pipe(Option.map((setUpApp) => launchApp(context, setUpApp)))
    ),
    Option.getOrElse(() => Promise.resolve(Either.left(NOT_ON_HOME_SCREEN)))
  )

function LaunchRoute(): JSX.Element {
  const { id } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const runAuthed = useRunAuthed()
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { data: setUpApps } = useSetUpApps()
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
      launch={(entryKey) => openEntry(context, { homeScreen, setUpApps }, entryKey)}
      goHome={(problem) => {
        rememberLaunchProblem(queryClient, id, problem)
        if (problem._tag === 'NotSetUp') {
          void queryClient.invalidateQueries({ queryKey: SET_UP_APPS_QUERY_KEY })
        }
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
        ...setUpAppsQueryOptions(context.runAuthed),
        staleTime: 'static',
      }),
    ]),
  component: LaunchRoute,
})

export { LaunchScreen, openEntry, Route }
