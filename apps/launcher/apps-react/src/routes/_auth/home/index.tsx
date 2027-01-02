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
  rectSortingStrategy,
} from '@dnd-kit/sortable'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  entryOfHomeTile,
  HomeScreen,
  HomeScreenText,
  type HomeTile,
  makeAppsOfferedForHomeScreen,
  makeHomeTiles,
  type SetUpApp,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  AsyncErrorView,
  ConfirmDialog,
  ErrorBanner,
  PageHeader,
  SettingsLink,
} from '@wildflowerhealthio/react-tundraish'
import {
  WALKTHROUGH_ANCHOR_ATTRIBUTE,
  walkthroughAnchor,
} from '@wildflowerhealthio/walkthrough-core'
import { Walkthrough } from '@wildflowerhealthio/walkthrough-react'
import { Array, Either, Equal, Match, Option, Schema } from 'effect'
import { Fragment, type JSX, type ReactNode, useEffect, useRef, useState } from 'react'

import { useAppsNotSetUpTakenOff } from '../../../home-screen/apps-not-set-up.ts'
import { runFirstRun, runStartNewHomeScreen } from '../../../home-screen/first-run.ts'
import { useHomeScreenChanges } from '../../../home-screen/home-screen-changes.ts'
import {
  HOME_SCREEN_QUERY_KEY,
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import {
  DAMAGED_MESSAGE,
  FROM_OLDER_LAUNCHER_MESSAGE,
  FROM_NEWER_LAUNCHER_MESSAGE,
  HomeScreenSaveNotice,
} from '../../../home-screen/home-screen-save-notice.tsx'
import { ServerNeedsUpdate } from '../../../home-screen/server-needs-update.tsx'
import { UnknownEntriesNote } from '../../../home-screen/unknown-entries-note.tsx'
import { usePickedLaunchPatient } from '../../../launch-patient/picked-launch-patient.ts'
import { useRunAuthed } from '../../../router-context.ts'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'
import { AppCatalogPageLink } from '../../../set-up-apps/app-catalog-page-link.tsx'
import { missingScopeOr } from '../../../set-up-apps/missing-scope-or.ts'
import {
  readSetUpAppsWaitingTheFirstTime,
  SET_UP_APPS_QUERY_KEY,
  type SetUpAppsOnPage,
  SetUpAppsReading,
  setUpAppsOf,
  useSetUpAppsReading,
} from '../../../set-up-apps/set-up-apps-query.ts'
import { SetUpAppsUnreadNotice } from '../../../set-up-apps/set-up-apps-unread-notice.tsx'
import {
  LAUNCHER_WALKTHROUGH_STEPS,
  LauncherWalkthroughAnchor,
  ShowWalkthroughAgain,
  useHomeWalkthrough,
} from './-home-walkthrough.ts'
import type { LaunchProblem } from './-launch-error.ts'
import {
  forgetLaunchProblem,
  rememberLaunchProblem,
  SET_UP_APPS_UNREAD,
  useLaunchProblem,
} from './-launch-error.ts'
import { LaunchPatientPicker } from './-launch-patient-picker.tsx'
import { launchApp, type LaunchContext } from './-launch.ts'
import { useLaunchingEntry } from './-launching-entry.ts'
import { focusNextOffer, OfferedApps } from './-offered-apps.tsx'
import { type LaunchPlace, SortableHomeTile, tileNameOf } from './-tiles.tsx'
import homeStyles from '../../../styles/apps-home.module.css'
import tileStyles from './-tiles.module.css'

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
  /** A sentence, or a missing scope, which the app's own renderer names. */
  readonly message: unknown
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
 * first home screen, the apps that come with the server and are set up on
 * it, once, saying so meanwhile.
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
    <HomeScreenState
      message={missingScopeOr(
        'Couldn’t set up your home screen. Try again in a moment.',
        setUp.error
      )}
    >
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
 * A stored home screen this build can't show but may replace, one an older
 * launcher saved or whose text is damaged: `message` says which, with a way
 * to start a new one, which replaces it once `replacing` is confirmed.
 * Never written over unasked.
 */
const UnshownHomeScreen = ({
  storedHomeScreen,
  message,
  replacing,
}: {
  readonly storedHomeScreen: StoredHomeScreen
  readonly message: string
  /** What the confirmation says a new start replaces it with. */
  readonly replacing: string
}): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const startNew = useMutation({
    mutationFn: () => runStartNewHomeScreen(runAuthed, queryClient, storedHomeScreen),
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
          ? missingScopeOr(
              'Couldn’t start a new home screen. Try again in a moment.',
              startNew.error
            )
          : message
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
          {replacing}
        </ConfirmDialog>
      </>
    </HomeScreenState>
  )
}

/** Why a launch was refused: a plain sentence, the server's words beneath, and what to do. */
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

/** Why the last launch of a tile didn't open its app, with Dismiss. */
const LaunchProblemNotice = ({
  problem,
  dismiss,
}: {
  readonly problem: LaunchProblem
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
    Match.tag('NotSetUp', ({ appName }) => (
      <RefusalNotice
        message={`${appName} isn’t set up on your server any more.`}
        serverSaid={Option.none()}
      >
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
  { runAuthed, launchPatient }: Omit<LaunchContext, 'navigate'>,
  setUpApp: SetUpApp
): ReturnType<typeof launchApp> => {
  const tab = window.open('', '_blank')
  return launchApp(
    {
      runAuthed,
      launchPatient,
      navigate: (url) => {
        if (tab === null) {
          window.open(url, '_blank', 'noopener,noreferrer')
          return
        }
        tab.opener = null
        tab.location.replace(url)
      },
    },
    setUpApp
  ).then((result) => {
    if (Either.isLeft(result)) tab?.close()
    return result
  })
}

interface HomeTilesProps {
  readonly homeScreen: HomeScreen.Type
  /** The apps set up on the server, as far as the page has read them, and a way to read them again. */
  readonly setUpAppsOnPage: SetUpAppsOnPage
  /** Whether the home screen is being arranged (the `?edit` search param). */
  readonly editing: boolean
  /** The key of the entry whose last launch didn't open its app, from `?launchError`. */
  readonly launchError: string | undefined
  /**
   * Called with the key of the entry whose launch didn't open its app, its
   * problem already kept, or with none once a launch opened its app or its
   * problem was dismissed.
   */
  readonly onLaunchResult: (failedEntryKey: Option.Option<string>) => void
}

/** What a tap on `tile` does: its link or button, not its remove badge. */
const tapTargetOf = (tile: HTMLElement): HTMLElement | null =>
  tile.querySelector<HTMLElement>(':is(a, button:not([data-action]))')

/**
 * Moves focus to what a tap on the tile of `entryKey` among `tiles` does; to
 * the first tile's, when that tile is gone (its app taken off the home
 * screen); or to the Settings gear, when no tile is left.
 */
const focusTileOf = (tiles: HTMLUListElement | null, entryKey: string): void => {
  const shownTiles = [...(tiles?.querySelectorAll<HTMLElement>('li[data-entry-key]') ?? [])]
  Array.findFirst(shownTiles, (tile) => tile.dataset['entryKey'] === entryKey).pipe(
    Option.orElse(() => Array.head(shownTiles)),
    Option.flatMapNullable(tapTargetOf),
    Option.orElse(() =>
      Option.fromNullable(
        document.querySelector<HTMLElement>(
          `[${WALKTHROUGH_ANCHOR_ATTRIBUTE}="${LauncherWalkthroughAnchor.settings}"]`
        )
      )
    ),
    Option.map((target) => {
      target.focus()
    })
  )
}

/** The home-screen key of the entry `homeTile` shows. */
const entryKeyOfHomeTile = (homeTile: HomeTile): string =>
  HomeScreen.entryKeyOf(entryOfHomeTile(homeTile))

/**
 * The home screen's tiles, in its order: its bookmarks, and its apps that
 * are set up on the server (`makeHomeTiles`); an app that isn't any more is
 * taken off the home screen (`useAppsNotSetUpTakenOff`). Above them, unless
 * arranging, who apps are opened for (`LaunchPatientPicker`). Arranging moves
 * and removes tiles, each change one write, queued. Entries this build
 * doesn't understand aren't shown; arranging says how many there are.
 */
const HomeTiles = ({
  homeScreen,
  setUpAppsOnPage,
  editing,
  launchError,
  onLaunchResult,
}: HomeTilesProps): JSX.Element => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const { pickedPatient } = usePickedLaunchPatient()
  const { changeHomeScreen, isSaving, saveFailure } = useHomeScreenChanges()
  const setUpApps = setUpAppsOf(setUpAppsOnPage.reading)
  useAppsNotSetUpTakenOff(homeScreen, setUpApps)
  const tilesRef = useRef<HTMLUListElement>(null)
  // While the apps set up are unread, nothing names an app: only bookmarks show.
  const tiles = makeHomeTiles(
    homeScreen,
    Option.getOrElse(setUpApps, () => [])
  )
  // The page reads the apps set up again and says itself when it can't: a
  // launch that failed for that reason is neither said a second time nor
  // left up over the apps once they are read.
  const launchProblem = useLaunchProblem(launchError).pipe(
    Option.filter((problem) => !Equal.equals(problem, SET_UP_APPS_UNREAD))
  )
  // Dismiss takes focus back to the tile the notice was about, not to the
  // top of the page, where the notice was.
  const dismissLaunchProblem = (): void => {
    if (launchError !== undefined) forgetLaunchProblem(queryClient, launchError)
    onLaunchResult(Option.none())
    if (launchError !== undefined) focusTileOf(tilesRef.current, launchError)
  }

  const sensors = useSensors(
    // A small activation distance lets a plain click reach the tile's link
    // instead of being swallowed as a (zero-distance) drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const { launchingEntryKey, onLaunchStarted, onLaunchFailed } = useLaunchingEntry()

  // A launch goes out for the patient picked above the tiles. One the server
  // refuses as not set up reads the server's list of clients again, which
  // takes the app off the home screen.
  const launchTile = (setUpApp: SetUpApp, place: LaunchPlace): void => {
    const entryKey = HomeScreen.appKeyOf(setUpApp.softwareId)
    // Home stays on screen over a launch into a new tab, so only one here keeps its tile pressed.
    if (place === 'here') onLaunchStarted(entryKey)
    const launching =
      place === 'newTab'
        ? launchInNewTab({ runAuthed, launchPatient: pickedPatient }, setUpApp)
        : launchApp(
            { runAuthed, launchPatient: pickedPatient, navigate: navigateToLaunch },
            setUpApp
          )
    void launching.then(
      Either.match({
        onLeft: (problem) => {
          rememberLaunchProblem(queryClient, entryKey, problem)
          if (problem._tag === 'NotSetUp') {
            void queryClient.invalidateQueries({ queryKey: SET_UP_APPS_QUERY_KEY })
          }
          onLaunchFailed(entryKey)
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
      (homeTile) => entryKeyOfHomeTile(homeTile) === entryKey
    ).pipe(
      Option.flatMap((index) =>
        Array.get(tiles, index).pipe(
          Option.map((homeTile) => ({ entryKey, index, name: tileNameOf(homeTile) }))
        )
      )
    )
    changeHomeScreen((current) => HomeScreen.withoutEntry(current, entryKey))
  }

  // Each app newly set up is offered once, above the tiles; not while the
  // home screen is being arranged. After an answer, focus goes to the next
  // offer, else, once the home screen shows the answer, to the app just
  // added, or to the first tile.
  // An answered offer goes at once, while this page's changes are saving;
  // once they are done, the home screen decides: the answer shows, or a
  // change that failed was taken back and the app is offered again.
  const [answeredWhileSaving, setAnsweredWhileSaving] = useState<ReadonlySet<string>>(new Set())
  const answeredOffers = isSaving ? answeredWhileSaving : new Set<string>()
  const offeredApps = editing
    ? []
    : makeAppsOfferedForHomeScreen(
        homeScreen,
        Option.getOrElse(setUpApps, () => [])
      ).filter(({ softwareId }) => !answeredOffers.has(softwareId))
  const focusAfterAnswering = useRef(
    Option.none<{ readonly softwareId: string; readonly added: boolean }>()
  )
  useEffect(() => {
    const answered = focusAfterAnswering.current.pipe(
      Option.filter(({ softwareId, added }) =>
        added
          ? HomeScreen.showsApp(homeScreen, softwareId)
          : HomeScreen.keepsOff(homeScreen, softwareId)
      )
    )
    if (Option.isNone(answered)) return
    focusAfterAnswering.current = Option.none()
    focusTileOf(tilesRef.current, HomeScreen.appKeyOf(answered.value.softwareId))
  }, [homeScreen])
  const answerOffer = (setUpApp: SetUpApp, added: boolean): void => {
    const { softwareId } = setUpApp
    if (!focusNextOffer(softwareId, answeredOffers)) {
      focusAfterAnswering.current = Option.some({ softwareId, added })
    }
    setAnsweredWhileSaving(new Set([...answeredOffers, softwareId]))
    changeHomeScreen((current) =>
      added
        ? HomeScreen.withApp(current, softwareId)
        : HomeScreen.withAppKeptOff(current, softwareId)
    )
  }
  const addToHomeScreen = (setUpApp: SetUpApp): void => {
    answerOffer(setUpApp, true)
  }
  const keepOffHomeScreen = (setUpApp: SetUpApp): void => {
    answerOffer(setUpApp, false)
  }

  return (
    <>
      <HomeScreenSaveNotice saveFailure={saveFailure} />
      <SetUpAppsUnreadNotice {...setUpAppsOnPage} />
      {launchProblem.pipe(
        Option.map((problem) => (
          <LaunchProblemNotice key="launch" problem={problem} dismiss={dismissLaunchProblem} />
        )),
        Option.getOrNull
      )}
      <OfferedApps
        offeredApps={offeredApps}
        addToHomeScreen={addToHomeScreen}
        keepOffHomeScreen={keepOffHomeScreen}
      />
      {editing ? null : <LaunchPatientPicker />}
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
          <SortableContext items={tiles.map(entryKeyOfHomeTile)} strategy={rectSortingStrategy}>
            <ul
              ref={tilesRef}
              className={tileStyles['tiles']}
              {...walkthroughAnchor(LauncherWalkthroughAnchor.appTiles)}
            >
              {tiles.map((homeTile) => (
                <SortableHomeTile
                  key={entryKeyOfHomeTile(homeTile)}
                  homeTile={homeTile}
                  editing={editing}
                  launching={Option.contains(launchingEntryKey, entryKeyOfHomeTile(homeTile))}
                  launchApp={launchTile}
                  removeFromHomeScreen={removeFromHomeScreen}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        setUpApps.pipe(
          Option.map((readSetUpApps) =>
            Array.isNonEmptyReadonlyArray(readSetUpApps) ? (
              <p key="empty" className="text-body-2">
                Nothing is on your home screen. Add the apps set up on your server in Settings,
                under Apps.
              </p>
            ) : (
              <Fragment key="none-set-up">
                <p className="text-body-2">
                  Nothing is on your home screen, and no app is set up on your server. Apps are
                  added to your server in the App Catalog.
                </p>
                <AppCatalogPageLink />
              </Fragment>
            )
          ),
          // Still reading, with nothing yet to show: say so, never a blank page.
          Option.getOrElse(() =>
            SetUpAppsReading.$is('Unread')(setUpAppsOnPage.reading) &&
            Option.isNone(setUpAppsOnPage.reading.failure) ? (
              <p key="reading" className="text-body-2" role="status">
                Reading the apps set up on your server…
              </p>
            ) : null
          )
        )
      )}
      {editing ? <UnknownEntriesNote homeScreen={homeScreen} /> : null}
      <p className="sr-only" role="status" aria-live="polite">
        {removalAnnouncement}
      </p>
    </>
  )
}

/** How a screen reader is told to move a tile with the keyboard. */
const DRAG_INSTRUCTIONS =
  'To move this tile, press Space or Enter to pick it up, the arrow keys to move it, and Space or Enter again to put it down, or Escape to leave it where it was.'

/** What a screen reader hears as a tile of `tiles` is moved, each named as the Owner sees it. */
const dragAnnouncementsOf = (tiles: readonly HomeTile[]): Announcements => {
  const indexOf = (key: UniqueIdentifier): number =>
    tiles.findIndex((homeTile) => entryKeyOfHomeTile(homeTile) === String(key))
  const nameOf = (key: UniqueIdentifier): string =>
    Array.get(tiles, indexOf(key)).pipe(
      Option.map(tileNameOf),
      Option.getOrElse(() => 'This tile')
    )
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

interface AppsHomeBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  /** The apps set up on the server, as far as the page has read them, and a way to read them again. */
  readonly setUpAppsOnPage: SetUpAppsOnPage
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
  setUpAppsOnPage,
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
                  setUpAppsOnPage={setUpAppsOnPage}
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
              Match.tag('FromOlderLauncher', () => (
                <UnshownHomeScreen
                  key="older"
                  storedHomeScreen={stored}
                  message={FROM_OLDER_LAUNCHER_MESSAGE}
                  replacing="Your saved home screen will be replaced by the apps that came with your server, and your bookmarks kept. This can’t be undone."
                />
              )),
              Match.tag('Damaged', () => (
                <UnshownHomeScreen
                  key="damaged"
                  storedHomeScreen={stored}
                  message={DAMAGED_MESSAGE}
                  replacing="Your saved home screen, bookmarks included, will be replaced by the apps that came with your server. This can’t be undone."
                />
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
 * Owner-facing apps landing. The route `loader` reads the home screen into
 * the shared `QueryClient`, so the component renders it synchronously from
 * cache; a failure of that read propagates to the route's `errorComponent`,
 * {@link AppsHomeError}. The loader also starts the read of the apps set up
 * on the server, and the first time waits a moment on it
 * (`readSetUpAppsWaitingTheFirstTime`), so the page arrives with its tiles; after that,
 * or when the read is slow, the page shows them once read, or a notice that
 * it couldn't.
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
  const setUpAppsOnPage = useSetUpAppsReading()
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
        setUpAppsOnPage={setUpAppsOnPage}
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
        open={
          walkthrough.open &&
          edit !== true &&
          showsTiles &&
          Option.isSome(setUpAppsOf(setUpAppsOnPage.reading))
        }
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
  loader: async ({ context }) => {
    const [storedHomeScreen] = await Promise.all([
      context.queryClient.query({
        ...homeScreenQueryOptions(context.runAuthed),
        staleTime: 'static',
      }),
      readSetUpAppsWaitingTheFirstTime(context.queryClient, context.runAuthed),
    ])
    return storedHomeScreen
  },
  component: AppsHomeScreen,
  errorComponent: AppsHomeError,
})

// `AppsHomeBody`, `AppsHomeError` and `validateHomeSearch` are exported for
// unit tests (the body renders independently of the route loader); grouped
// with `Route` into one declaration for `import/group-exports`.
export { AppsHomeBody, AppsHomeError, dragAnnouncementsOf, Route, validateHomeSearch }
