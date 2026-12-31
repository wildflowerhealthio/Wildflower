// oxlint-disable import/max-dependencies -- the home screen composes its tiles, their arranging, launching, its first run and the launcher's walkthrough
import {
  type Announcements,
  DndContext,
  type UniqueIdentifier,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import {
  type UseQueryResult,
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { CatalogAppStanding } from '@wildflowerhealthio/app-catalog-core-js/registration'
import {
  type CatalogReading,
  HomeScreen,
  HomeScreenText,
  startNewHomeScreen,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  AsyncErrorView,
  ConfirmDialog,
  ErrorBanner,
  PageHeader,
  SettingsLink,
} from '@wildflowerhealthio/react-tundraish'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Walkthrough } from '@wildflowerhealthio/walkthrough-react'
import { Array, Either, Match, Option, Schema } from 'effect'
import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react'

import { AddAppDialog } from '../../../catalog-apps/add-app-dialog.tsx'
import {
  type CatalogAppChange,
  type CatalogEntry,
  entryKeyOf,
  useCatalogAppChanges,
  useCatalogAppStandings,
} from '../../../catalog-apps/catalog-app-changes.ts'
import { changeFailureReasonOf, tookEffect } from '../../../catalog-apps/catalog-app-notes.ts'
import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import { HomeScreenFollowUpNote } from '../../../catalog-apps/home-screen-follow-up-note.tsx'
import { catalogAppStandingQueryKey } from '../../../catalog-apps/standing-cache.ts'
import { runFirstRun } from '../../../home-screen/first-run.ts'
import { useHomeScreenChanges } from '../../../home-screen/home-screen-changes.ts'
import {
  HOME_SCREEN_QUERY_KEY,
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import {
  DAMAGED_MESSAGE,
  FROM_NEWER_LAUNCHER_MESSAGE,
  HomeScreenSaveNotice,
} from '../../../home-screen/home-screen-save-notice.tsx'
import { ServerNeedsUpdate } from '../../../home-screen/server-needs-update.tsx'
import { UnknownEntriesNote } from '../../../home-screen/unknown-entries-note.tsx'
import { useRunAuthed } from '../../../router-context.ts'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'
import {
  LAUNCHER_WALKTHROUGH_STEPS,
  LauncherWalkthroughAnchor,
  ShowWalkthroughAgain,
  useHomeWalkthrough,
} from './-home-walkthrough.ts'
import type { LaunchProblem } from './-launch-error.ts'
import { forgetLaunchProblem, rememberLaunchProblem, useLaunchProblem } from './-launch-error.ts'
import { launchApp, type LaunchableApp, type LaunchContext } from './-launch.ts'
import {
  entryOfTile,
  HomeTile,
  makeHomeTile,
  type LaunchPlace,
  SortableHomeTile,
  spokenNameOf,
} from './-tiles.tsx'
import tileStyles from '../../../styles/app-tiles.module.css'
import homeStyles from '../../../styles/apps-home.module.css'

export interface HomeSearch {
  /**
   * The key of the home-screen entry whose last launch didn't open its app.
   * Only the key: what went wrong is kept in this page's memory
   * (`-launch-error.ts`), and a key it kept nothing for shows nothing.
   */
  readonly launchError?: string
  /**
   * Present (`?edit=true`) while the home screen is being arranged: tiles drag
   * to reorder and carry a remove badge instead of opening. Settings' "Arrange
   * home screen" row links here with it (`settings-fragments.ts`); the header's
   * Done drops it.
   */
  readonly edit?: true
  /**
   * Present (`?walkthrough=show`) to show the launcher's walkthrough over its
   * record: Settings' "Show walkthrough again" row links here with it
   * (`settings-fragments.ts`), and the walkthrough drops it once it closes.
   */
  readonly walkthrough?: typeof ShowWalkthroughAgain.Type
}

const isShowWalkthroughAgain = Schema.is(ShowWalkthroughAgain)

/** Validate `/home`'s search: keep a string `launchError` param (an entry's
 * key), an `edit` param of `true` (the router parses `?edit=true` to the
 * boolean) and a `walkthrough` param of `show`, drop anything else. */
const validateHomeSearch = (search: Record<string, unknown>): HomeSearch => {
  const launchError = search['launchError']
  const walkthrough = search['walkthrough']
  return {
    ...(typeof launchError === 'string' ? { launchError } : {}),
    ...(search['edit'] === true ? { edit: true } : {}),
    ...(isShowWalkthroughAgain(walkthrough) ? { walkthrough } : {}),
  }
}

/** A state of the whole home screen in place of its tiles: a message, and the one thing to do about it. */
const HomeScreenState = ({
  message,
  children,
}: {
  readonly message: string
  readonly children?: ReactNode
}): JSX.Element => (
  <div className={homeStyles['apps-home__state']}>
    <ErrorBanner error={message} />
    {children}
  </div>
)

/**
 * A quiet button that reloads this page, labelled for what it does: it
 * loads whatever launcher is published at this address, which may be no
 * newer (a PR preview), so it promises nothing.
 */
const CheckForNewerVersionButton = (): JSX.Element => (
  <button
    type="button"
    className="button-3 ghost"
    onClick={() => {
      window.location.reload()
    }}
  >
    Check for a newer version
  </button>
)

/**
 * The first run against a server that keeps no home screen: it writes the
 * default home screen, once, saying so meanwhile. It adds no app to the
 * server: a tile whose app isn't added for its catalog entry asks to add it.
 */
const SettingUpHomeScreen = (): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const setUp = useMutation({
    mutationFn: () => runFirstRun(runAuthed, queryClient),
  })
  const { mutate: setUpOnce } = setUp
  // Once per mount: a re-render (or StrictMode's double effect) must not set
  // up twice. A second tab's run is answered with the first's home screen.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    setUpOnce()
  }, [setUpOnce])
  return setUp.isError ? (
    <HomeScreenState message="Couldn’t set up your home screen. Try again in a moment.">
      <button
        type="button"
        className="button-2 outline"
        onClick={() => {
          setUp.mutate()
        }}
      >
        Try again
      </button>
    </HomeScreenState>
  ) : (
    <p className="text-body-2" role="status">
      Setting up your home screen…
    </p>
  )
}

/**
 * A stored home screen whose text is damaged: said plainly, with a way to
 * start a new one, which replaces it once confirmed. Never written over
 * unasked.
 */
const DamagedHomeScreen = ({
  storedHomeScreen,
}: {
  readonly storedHomeScreen: StoredHomeScreen
}): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const startNew = useMutation({
    mutationFn: () => runAuthed(startNewHomeScreen(storedHomeScreen, WILDFLOWER_CATALOG_SOURCE)),
    onSuccess: (started) => {
      queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(started))
    },
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
    },
  })
  return (
    <HomeScreenState
      message={
        startNew.isError
          ? 'Couldn’t start a new home screen. Try again in a moment.'
          : DAMAGED_MESSAGE
      }
    >
      <>
        <button
          type="button"
          className="button-2 outline"
          disabled={startNew.isPending}
          onClick={() => {
            setConfirming(true)
          }}
        >
          {startNew.isPending ? 'Starting a new home screen…' : 'Start a new home screen'}
        </button>
        <ConfirmDialog
          open={confirming}
          title="Start a new home screen?"
          confirmLabel="Start a new home screen"
          destructive
          pending={false}
          onConfirm={() => {
            setConfirming(false)
            startNew.mutate()
          }}
          onCancel={() => {
            setConfirming(false)
          }}
        >
          Your saved home screen, bookmarks included, will be replaced by the starting apps. This
          can’t be undone.
        </ConfirmDialog>
      </>
    </HomeScreenState>
  )
}

/** Why a launch or an add was refused: a plain sentence, the server's words beneath, and what to do above nothing. */
const RefusalNotice = ({
  message,
  serverSaid,
  children,
}: {
  readonly message: string
  readonly serverSaid: Option.Option<string>
  readonly children?: ReactNode
}): JSX.Element => (
  <div className={homeStyles['apps-home__refusal']} role="alert">
    <p className={cn(homeStyles['apps-home__refusal-message'], 'text-body-3')}>{message}</p>
    {serverSaid.pipe(
      Option.map((detail) => (
        <p key="server-said" className={homeStyles['apps-home__server-said']}>
          Your server said: {detail}
        </p>
      )),
      Option.getOrNull
    )}
    {children === undefined ? null : (
      <div className={homeStyles['apps-home__refusal-actions']}>{children}</div>
    )}
  </div>
)

/**
 * Why the last launch of a tile didn't open its app, with Dismiss, and, for
 * an app not added to the server, a way to add it (`addApp`, once where the
 * app stands is known).
 */
const LaunchProblemNotice = ({
  problem,
  addApp,
  dismiss,
}: {
  readonly problem: LaunchProblem
  readonly addApp: Option.Option<() => void>
  readonly dismiss: () => void
}): JSX.Element => {
  const dismissButton = (
    <button type="button" className="button-3 outline" onClick={dismiss}>
      Dismiss
    </button>
  )
  return Match.value(problem).pipe(
    Match.tag('NotAllowed', ({ insufficientScope }) => (
      <div className={homeStyles['apps-home__state']}>
        <ErrorBanner error={insufficientScope} />
        {dismissButton}
      </div>
    )),
    Match.tag('Refused', ({ message, serverSaid }) => (
      <RefusalNotice message={message} serverSaid={serverSaid}>
        {dismissButton}
      </RefusalNotice>
    )),
    Match.tag('NotAdded', ({ appName }) => (
      <RefusalNotice
        message={`${appName} isn’t added to your server yet.`}
        serverSaid={Option.none()}
      >
        {addApp.pipe(
          Option.map((add) => (
            <button key="add" type="button" className="button-3 filled" onClick={add}>
              Add {appName}
            </button>
          )),
          Option.getOrNull
        )}
        {dismissButton}
      </RefusalNotice>
    )),
    Match.exhaustive
  )
}

/** Move this tab to the URL that opens the app. */
const navigateToLaunch = (url: string): void => {
  window.location.assign(url)
}

/**
 * Launch into a new tab. The tab is opened now, inside the click, because a
 * popup blocker only lets a page open one from a user gesture — not after the
 * launch request resolves. It then follows the app's URL, or closes again when
 * the launch failed. `opener` is dropped before the app loads so it can't
 * reach back into this page.
 */
const launchInNewTab = (
  runAuthed: LaunchContext['runAuthed'],
  launchableApp: LaunchableApp
): ReturnType<typeof launchApp> => {
  const tab = window.open('', '_blank')
  return launchApp(
    {
      runAuthed,
      navigate: (url) => {
        if (tab === null) {
          window.open(url, '_blank', 'noopener,noreferrer')
          return
        }
        tab.opener = null
        tab.location.replace(url)
      },
    },
    launchableApp
  ).then((result) => {
    if (Either.isLeft(result)) tab?.close()
    return result
  })
}

interface HomeTilesProps {
  readonly homeScreen: HomeScreen.Type
  readonly catalogReadings: readonly CatalogReading[]
  /** Whether the home screen is being arranged (the `?edit` search param). */
  readonly editing: boolean
  /** The key of the entry whose last launch didn't open its app, from `?launchError`. */
  readonly launchError: string | undefined
  /**
   * Called with the key of the entry whose launch didn't open its app, its
   * problem already kept, or with none once a launch opened its app or its
   * problem was dismissed or mended.
   */
  readonly onLaunchResult: (failedEntryKey: Option.Option<string>) => void
}

/** Moves focus to what a tap on the tile of `entryKey` among `tiles` does, if the tile is shown. */
const focusTileOf = (tiles: HTMLUListElement | null, entryKey: string): void => {
  Array.findFirst(
    [...(tiles?.querySelectorAll<HTMLElement>('li[data-entry-key]') ?? [])],
    (tile) => tile.dataset['entryKey'] === entryKey
  ).pipe(
    Option.flatMapNullable((tile) =>
      tile.querySelector<HTMLElement>(':is(a, button:not([data-action]))')
    ),
    Option.map((target) => {
      target.focus()
    })
  )
}

/**
 * The home screen's tiles, in its order, each by what its entry is and where
 * its app stands. Arranging moves and removes tiles, each change one write,
 * queued; a tile known to need adding asks to add its app to the server.
 * Entries this build doesn't understand aren't shown; arranging says how
 * many there are.
 */
const HomeTiles = ({
  homeScreen,
  catalogReadings,
  editing,
  launchError,
  onLaunchResult,
}: HomeTilesProps): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const { changeHomeScreen, saveFailure } = useHomeScreenChanges()
  const catalogAppChanges = useCatalogAppChanges()
  const [changeToConfirmAdding, setChangeToConfirmAdding] = useState(
    Option.none<CatalogAppChange>()
  )
  // The app last added from its tile: why, if it was refused, shows above the
  // tiles; once the add settles, focus goes to its tile.
  const [lastAdded, setLastAdded] = useState(Option.none<CatalogEntry>())
  const tilesRef = useRef<HTMLUListElement>(null)
  const focusAfterAdding = useRef(Option.none<string>())
  const addSettled = !catalogAppChanges.isChanging
  useEffect(() => {
    if (!addSettled || Option.isNone(focusAfterAdding.current)) return
    const entryKey = focusAfterAdding.current.value
    focusAfterAdding.current = Option.none()
    focusTileOf(tilesRef.current, entryKey)
  }, [addSettled])
  const tiles = Array.map(HomeScreen.knownEntriesOf(homeScreen), (entry) =>
    makeHomeTile(catalogReadings, entry)
  )
  const launchProblem = useLaunchProblem(launchError)
  const dismissLaunchProblem = (): void => {
    if (launchError !== undefined) forgetLaunchProblem(queryClient, launchError)
    onLaunchResult(Option.none())
  }
  // Dismiss takes focus back to the tile the notice was about, not to the
  // top of the page, where the notice was.
  const dismissLaunchProblemByHand = (): void => {
    dismissLaunchProblem()
    if (launchError !== undefined) focusTileOf(tilesRef.current, launchError)
  }
  const standings = new Map(
    useCatalogAppStandings(
      Array.filterMap(tiles, (tile) =>
        HomeTile.$is('CatalogAppTile')(tile) ? Option.some(tile.catalogEntry) : Option.none()
      )
    ).map(([catalogEntry, standing]) => [entryKeyOf(catalogEntry), standing] as const)
  )
  const standingOf = (tile: HomeTile): Option.Option<UseQueryResult<CatalogAppStanding>> =>
    HomeTile.$is('CatalogAppTile')(tile)
      ? Option.fromNullable(standings.get(entryKeyOf(tile.catalogEntry)))
      : Option.none()

  /** The change that adds the app of the entry `entryKey`, once its standing says it isn't added. */
  const changeToAddFor = (entryKey: string | undefined): Option.Option<CatalogAppChange> =>
    Array.findFirst(tiles, (tile) => HomeScreen.entryKeyOf(entryOfTile(tile)) === entryKey).pipe(
      Option.flatMap((tile) =>
        HomeTile.$is('CatalogAppTile')(tile)
          ? Option.fromNullable(standings.get(entryKeyOf(tile.catalogEntry))?.data).pipe(
              Option.flatMap((standing) =>
                standing._tag === 'NotAdded' || standing._tag === 'AddedOutsideCatalog'
                  ? Option.some({ ...tile.catalogEntry, clientMetadata: standing.clientMetadata })
                  : Option.none()
              )
            )
          : Option.none()
      )
    )

  const sensors = useSensors(
    // A small activation distance lets a plain click reach the tile's link
    // instead of being swallowed as a (zero-distance) drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  // A launch that didn't open its app reads where the app stands again, so
  // its tile shows whether it needs adding.
  const launchTile = (launchableApp: LaunchableApp, place: LaunchPlace): void => {
    const launchedTile = Array.findFirst(tiles, (tile) =>
      HomeTile.$is('CatalogAppTile')(tile) ? tile.catalogEntry.app === launchableApp.app : false
    )
    const launching =
      place === 'newTab'
        ? launchInNewTab(runAuthed, launchableApp)
        : launchApp({ runAuthed, navigate: navigateToLaunch }, launchableApp)
    void launching.then(
      Either.match({
        onLeft: (problem) => {
          const entryKey = launchedTile.pipe(
            Option.map((tile) => HomeScreen.entryKeyOf(entryOfTile(tile))),
            Option.getOrElse(() => '')
          )
          rememberLaunchProblem(queryClient, entryKey, problem)
          Option.map(launchedTile, (tile) =>
            HomeTile.$is('CatalogAppTile')(tile)
              ? queryClient.invalidateQueries({
                  queryKey: catalogAppStandingQueryKey(tile.catalogEntry),
                })
              : undefined
          )
          onLaunchResult(Option.some(entryKey))
        },
        onRight: () => {
          onLaunchResult(Option.none())
        },
      })
    )
  }

  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (over === null) return
    const movedEntryKey = String(active.id)
    const toEntryKey = String(over.id)
    changeHomeScreen((current) =>
      Option.getOrElse(
        HomeScreen.withEntryMoved(current, { movedEntryKey, toEntryKey }),
        () => current
      )
    )
  }

  // Once a removed tile is gone, focus goes where its remove button was: the
  // next tile's, the last one's, or Done when no tile is left.
  const focusAfterRemoving = useRef(
    Option.none<{ readonly entryKey: string; readonly index: number; readonly name: string }>()
  )
  // What a screen reader is told once a removal lands. dnd-kit's own live
  // region takes only its drag announcements, so removals have this one.
  const [removalAnnouncement, setRemovalAnnouncement] = useState('')
  useEffect(() => {
    const removal = focusAfterRemoving.current.pipe(
      Option.filter(({ entryKey }) => Option.isNone(HomeScreen.findEntry(homeScreen, entryKey)))
    )
    if (Option.isNone(removal)) return
    focusAfterRemoving.current = Option.none()
    setRemovalAnnouncement(`${removal.value.name} removed from your home screen.`)
    const removeButtons = tilesRef.current?.querySelectorAll<HTMLElement>('[data-action="remove"]')
    const target =
      removeButtons?.item(Math.min(removal.value.index, removeButtons.length - 1)) ??
      document.querySelector<HTMLElement>('[data-action="done"]')
    target?.focus()
  }, [homeScreen])
  const removeFromHomeScreen = (entryKey: string): void => {
    focusAfterRemoving.current = Array.findFirstIndex(
      tiles,
      (tile) => HomeScreen.entryKeyOf(entryOfTile(tile)) === entryKey
    ).pipe(
      Option.flatMap((index) =>
        Array.get(tiles, index).pipe(
          Option.map((tile) => ({ entryKey, index, name: spokenNameOf(tile, index + 1) }))
        )
      )
    )
    changeHomeScreen((current) => HomeScreen.withoutEntry(current, entryKey))
  }

  return (
    <>
      <HomeScreenSaveNotice saveFailure={saveFailure} />
      <HomeScreenSaveNotice saveFailure={catalogAppChanges.homeScreenSaveFailure} />
      {launchProblem.pipe(
        Option.map((problem) => (
          <LaunchProblemNotice
            key="launch"
            problem={problem}
            addApp={changeToAddFor(launchError).pipe(
              Option.map((change) => () => {
                setChangeToConfirmAdding(Option.some(change))
              })
            )}
            dismiss={dismissLaunchProblemByHand}
          />
        )),
        Option.getOrNull
      )}
      <HomeScreenFollowUpNote followUp={catalogAppChanges.homeScreenFollowUp} />
      {lastAdded.pipe(
        Option.flatMap((entry) =>
          catalogAppChanges.failureOf(entryKeyOf(entry)).pipe(
            // An add whose answer was lost but which the server made is no failure.
            Option.filter(
              (failure) =>
                !Option.fromNullable(standings.get(entryKeyOf(entry))).pipe(
                  Option.exists((standing) => tookEffect(failure, standing))
                )
            )
          )
        ),
        Option.map(changeFailureReasonOf),
        Option.map(({ message, serverSaid }) => (
          <RefusalNotice key="add" message={message} serverSaid={serverSaid} />
        )),
        Option.getOrNull
      )}
      {Array.isNonEmptyReadonlyArray(tiles) ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
          accessibility={{
            announcements: dragAnnouncementsOf(tiles),
            screenReaderInstructions: { draggable: DRAG_INSTRUCTIONS },
          }}
        >
          <SortableContext
            items={tiles.map((tile) => HomeScreen.entryKeyOf(entryOfTile(tile)))}
            strategy={verticalListSortingStrategy}
          >
            <ul
              ref={tilesRef}
              className={tileStyles['app-tiles']}
              {...walkthroughAnchor(LauncherWalkthroughAnchor.appTiles)}
            >
              {tiles.map((tile, index) => (
                <SortableHomeTile
                  key={HomeScreen.entryKeyOf(entryOfTile(tile))}
                  tile={tile}
                  position={index + 1}
                  standing={standingOf(tile)}
                  editing={editing}
                  launchApp={launchTile}
                  isChanging={catalogAppChanges.isChanging}
                  askToAddApp={(change) => {
                    setChangeToConfirmAdding(Option.some(change))
                  }}
                  removeFromHomeScreen={removeFromHomeScreen}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        <p className="text-body-2">
          No apps on your home screen. Browse apps in Settings to add some.
        </p>
      )}
      {editing ? <UnknownEntriesNote homeScreen={homeScreen} /> : null}
      <p className="sr-only" role="status" aria-live="polite">
        {removalAnnouncement}
      </p>
      <AddAppDialog
        changeToConfirm={changeToConfirmAdding}
        confirmAdding={(change) => {
          if (entryKeyOfCatalogEntry(change) === launchError) dismissLaunchProblem()
          catalogAppChanges.addApp(change)
          setLastAdded(Option.some(change))
          focusAfterAdding.current = Option.some(entryKeyOfCatalogEntry(change))
          setChangeToConfirmAdding(Option.none())
        }}
        cancelAdding={() => {
          setChangeToConfirmAdding(Option.none())
        }}
      />
    </>
  )
}

/** How a screen reader is told to move a tile with the keyboard. */
const DRAG_INSTRUCTIONS =
  'To move this tile, press Space or Enter to pick it up, the arrow keys to move it, and Space or Enter again to put it down, or Escape to leave it where it was.'

/** What a screen reader hears as a tile of `tiles` is moved, each named as the Owner sees it. */
const dragAnnouncementsOf = (tiles: readonly HomeTile[]): Announcements => {
  const indexOf = (key: UniqueIdentifier): number =>
    tiles.findIndex((tile) => HomeScreen.entryKeyOf(entryOfTile(tile)) === String(key))
  const nameOf = (key: UniqueIdentifier): string => {
    const index = indexOf(key)
    return Array.get(tiles, index).pipe(
      Option.map((tile) => spokenNameOf(tile, index + 1)),
      Option.getOrElse(() => 'This tile')
    )
  }
  /** Where `activeKey`'s tile goes relative to `overKey`'s, in words. */
  const placeOf = (activeKey: UniqueIdentifier, overKey: UniqueIdentifier): string =>
    `${indexOf(activeKey) < indexOf(overKey) ? 'after' : 'before'} ${nameOf(overKey)}`
  return {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    // Over its own place (as the first move after pick-up reports) says
    // nothing, so "Picked up" is heard rather than overwritten.
    onDragOver: ({ active, over }) =>
      over === null || over.id === active.id
        ? undefined
        : `${nameOf(active.id)} is ${placeOf(active.id, over.id)}.`,
    onDragEnd: ({ active, over }) =>
      over === null || over.id === active.id
        ? `${nameOf(active.id)} was put down where it was.`
        : `${nameOf(active.id)} moved ${placeOf(active.id, over.id)}.`,
    onDragCancel: ({ active }) => `${nameOf(active.id)} was left where it was.`,
  }
}

/** The home-screen key of the app of `catalogEntry`. */
const entryKeyOfCatalogEntry = ({ catalogBaseUrl, app }: CatalogEntry): string =>
  HomeScreen.catalogAppKeyOf({ catalog: catalogBaseUrl.href, id: app.id })

interface AppsHomeBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  readonly catalogReadings: readonly CatalogReading[]
  /** Whether the server advertises everything the launcher needs, once known. */
  readonly serverHasWhatTheLauncherNeeds: Option.Option<boolean>
  /** The key of the entry whose last launch didn't open its app, from `?launchError`. */
  readonly launchError?: string
  /**
   * Whether the home screen is being arranged (the `?edit` search param). Off
   * by default: tiles open on click and can't be dragged. On, tiles drag to
   * reorder and each carries a remove badge, and the header's Settings gear
   * gives way to Done.
   */
  readonly editing?: boolean
  /** Called when Done is pressed, so the route can drop the `?edit` param. */
  readonly onDoneEditing?: () => void
  /** Called with the entry whose launch failed, or none, so the route can reflect it into `?launchError`. */
  readonly onLaunchResult?: (failedEntryKey: Option.Option<string>) => void
}

/**
 * The home screen as the server keeps it: set up on a first run, read-only
 * when a newer launcher saved it, said plainly when its text is damaged, or
 * its tiles. A server that doesn't advertise what the launcher needs gets
 * only that, and nothing is written to it.
 */
const AppsHomeBody = ({
  storedHomeScreen,
  catalogReadings,
  serverHasWhatTheLauncherNeeds,
  launchError,
  editing = false,
  onDoneEditing,
  onLaunchResult,
}: AppsHomeBodyProps): JSX.Element => {
  // Arranging only a home screen this launcher may change.
  const arranging = editing && homeScreenCanBeChanged(storedHomeScreen)
  return (
    <>
      <PageHeader
        title="Apps"
        actions={
          arranging ? (
            <button
              type="button"
              className={cn('button', 'button-2', 'ghost', homeStyles['apps-home__done'])}
              data-action="done"
              onClick={() => {
                onDoneEditing?.()
              }}
            >
              Done
            </button>
          ) : (
            <SettingsLink
              href="/settings"
              label="Settings"
              {...walkthroughAnchor(LauncherWalkthroughAnchor.settings)}
            />
          )
        }
      />
      {Option.contains(serverHasWhatTheLauncherNeeds, false) ? (
        <div className={homeStyles['apps-home__state']}>
          <ServerNeedsUpdate />
        </div>
      ) : (
        storedHomeScreen.pipe(
          Option.map((stored) =>
            Match.value(stored.text).pipe(
              Match.tag('Readable', ({ homeScreen }) => (
                <HomeTiles
                  key="tiles"
                  homeScreen={homeScreen}
                  catalogReadings={catalogReadings}
                  editing={arranging}
                  launchError={launchError}
                  onLaunchResult={(failedEntryKey) => onLaunchResult?.(failedEntryKey)}
                />
              )),
              Match.tag('FromNewerLauncher', () => (
                <HomeScreenState key="newer" message={FROM_NEWER_LAUNCHER_MESSAGE}>
                  <CheckForNewerVersionButton />
                </HomeScreenState>
              )),
              Match.tag('Damaged', () => (
                <DamagedHomeScreen key="damaged" storedHomeScreen={stored} />
              )),
              Match.exhaustive
            )
          ),
          // A home screen is no use on a server its tiles can't launch from,
          // so the first run waits on the server's support.
          Option.getOrElse(() =>
            Option.contains(serverHasWhatTheLauncherNeeds, true) ? (
              <SettingUpHomeScreen key="setting-up" />
            ) : (
              <p key="checking" className="text-body-2" role="status">
                Checking your server…
              </p>
            )
          )
        )
      )}
    </>
  )
}

/**
 * Owner-facing apps landing. The route `loader` reads what the server
 * advertises, the home screen and the catalogs into the shared
 * `QueryClient`, so the component renders them synchronously from cache;
 * read failures propagate to the route's `errorComponent`,
 * {@link AppsHomeError}.
 *
 * The search params live in the URL, not in component state, so each change
 * to one keeps the others: a launch outcome arriving while the screen is being
 * arranged leaves `?edit` alone, and Done leaves a launch notice up.
 *
 * The launcher's walkthrough (`useHomeWalkthrough`) points at the tiles and
 * the Settings gear on a first visit, and when Settings asks for it again;
 * it waits while the screen is being arranged, when the gear gives way to
 * Done, and until there is a home screen.
 */
const AppsHomeScreen = (): JSX.Element => {
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { data: catalogReadings } = useSuspenseQuery(
    catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES)
  )
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  const { launchError, edit } = Route.useSearch()
  const navigate = Route.useNavigate()
  const walkthrough = useHomeWalkthrough()
  const showsTiles = Option.exists(storedHomeScreen, ({ text }) =>
    HomeScreenText.$is('Readable')(text)
  )
  return (
    <>
      <AppsHomeBody
        storedHomeScreen={storedHomeScreen}
        catalogReadings={catalogReadings}
        serverHasWhatTheLauncherNeeds={Option.fromNullable(serverSupport.data)}
        launchError={launchError}
        editing={edit === true}
        onDoneEditing={() => {
          // Replace rather than push: Back from the home screen then returns to
          // wherever arranging began (Settings), not into arranging again.
          void navigate({ search: (previous) => ({ ...previous, edit: undefined }), replace: true })
        }}
        onLaunchResult={(failedEntryKey) => {
          // Reflect the outcome into `?launchError`: a failure shows its
          // notice; a later success clears a stale one.
          void navigate({
            search: (previous) => ({
              ...previous,
              launchError: Option.getOrUndefined(failedEntryKey),
            }),
          })
        }}
      />
      <Walkthrough
        steps={LAUNCHER_WALKTHROUGH_STEPS}
        open={walkthrough.open && edit !== true && showsTiles}
        onFinish={walkthrough.finish}
        onSkip={walkthrough.skip}
        onPostpone={walkthrough.postpone}
      />
    </>
  )
}

/**
 * Home when the home screen can't be read: the header, so Settings stays in
 * reach, over the error body. A `403` because the session lacks a scope
 * renders through the app's ambient error renderer, which names it and
 * offers to sign in again.
 */
const AppsHomeError = ({ error }: { readonly error: unknown }): JSX.Element => (
  <>
    <PageHeader title="Apps" actions={<SettingsLink href="/settings" label="Settings" />} />
    <AsyncErrorView error={error} />
  </>
)

const Route = createFileRoute('/_auth/home/')({
  validateSearch: validateHomeSearch,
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
  component: AppsHomeScreen,
  errorComponent: AppsHomeError,
})

// `AppsHomeBody`, `AppsHomeError` and `validateHomeSearch` are exported for
// unit tests (the body renders independently of the route loader); grouped
// with `Route` into one declaration for `import/group-exports`.
export { AppsHomeBody, AppsHomeError, dragAnnouncementsOf, Route, validateHomeSearch }
