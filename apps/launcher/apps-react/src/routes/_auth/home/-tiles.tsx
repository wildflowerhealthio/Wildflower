import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Link } from '@tanstack/react-router'
import {
  entryOfHomeTile,
  HomeScreen,
  HomeTile,
  type SetUpApp,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Match, Option } from 'effect'
import type { CSSProperties, JSX, MouseEvent, ReactNode } from 'react'

import { AppIcon } from '../../../set-up-apps/app-icon.tsx'
import { appTileAnchor } from './-home-walkthrough.ts'
import tileStyles from './-tiles.module.css'

/** What a tile is called: its app's name, or its bookmark's. */
const tileNameOf: (homeTile: HomeTile) => string = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark.name,
  AppTile: ({ setUpApp }) => setUpApp.name,
})

/** Where a click on a launch tile opens the app. */
type LaunchPlace = 'here' | 'newTab'

/**
 * Where a click on a launch tile should open the app, or `undefined` to leave
 * the click to the browser. A plain primary click launches here; a primary
 * click with ctrl, cmd or shift, or a middle click, launches in a new tab —
 * what those clicks do to any link. Anything else (a right click's context
 * menu) is the browser's own.
 */
const launchPlaceFor = (click: {
  readonly button: number
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly shiftKey: boolean
}): LaunchPlace | undefined => {
  if (click.button === 1) return 'newTab'
  if (click.button !== 0) return undefined
  return click.ctrlKey || click.metaKey || click.shiftKey ? 'newTab' : 'here'
}

/** A tile's face: its icon over its name, cut at two lines beneath it. */
const HomeTileFace = ({ homeTile }: { readonly homeTile: HomeTile }): JSX.Element => {
  const name = tileNameOf(homeTile)
  const logo = HomeTile.$match(homeTile, {
    BookmarkTile: () => Option.none<string>(),
    AppTile: ({ setUpApp }) => setUpApp.logo,
  })
  return (
    <>
      <AppIcon logo={logo} name={name} className={tileStyles['tiles__icon']} />
      <span className={tileStyles['tiles__name']}>{name}</span>
    </>
  )
}

/**
 * What a screen reader hears for a bookmark's tile: its name, then its
 * subtitle, which the grid has no room to draw.
 */
const bookmarkLabelOf = (bookmark: HomeScreen.Bookmark): string =>
  bookmark.subtitle.pipe(
    Option.map((subtitle) => `${bookmark.name}, ${subtitle}`),
    Option.getOrElse(() => bookmark.name)
  )

/** What a tile is named to a screen reader and in its tooltip, in either mode. */
const tileLabelOf: (homeTile: HomeTile) => string = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmarkLabelOf(bookmark),
  AppTile: ({ setUpApp }) => setUpApp.name,
})

/**
 * An app's launch target: a real link to the app's launch route, by its
 * entry's key, so it behaves like any link — hover shows where it goes, and
 * right-click → "Open in new tab" works through the route. Clicks the page
 * can serve itself (see {@link launchPlaceFor}) are taken over, so the
 * launch rides this page's session instead of a fresh tab signing in first.
 */
const LaunchLink = ({
  entryKey,
  setUpApp,
  launching,
  launchApp,
  children,
}: {
  readonly entryKey: string
  readonly setUpApp: SetUpApp
  readonly launching: boolean
  readonly launchApp: (setUpApp: SetUpApp, place: LaunchPlace) => void
  readonly children: ReactNode
}): JSX.Element => {
  const takeOver = (event: MouseEvent<HTMLAnchorElement>): void => {
    const place = launchPlaceFor(event)
    if (place === undefined) return
    event.preventDefault()
    launchApp(setUpApp, place)
  }
  return (
    <Link
      to="/home/launch/$id"
      params={{ id: entryKey }}
      className={cn(
        tileStyles['tiles__face'],
        launching ? tileStyles['tiles__face--launching'] : null
      )}
      aria-label={setUpApp.name}
      title={setUpApp.name}
      rel="nofollow noreferrer"
      onClick={takeOver}
      onAuxClick={takeOver}
      {...walkthroughAnchor(appTileAnchor(setUpApp.softwareId))}
    >
      {children}
    </Link>
  )
}

/** Props for {@link SortableHomeTile}. */
interface SortableHomeTileProps {
  readonly homeTile: HomeTile
  /**
   * Home-screen edit mode. When `false` the tile does what it offers on click
   * and can't be dragged; when `true` dragging is armed, a click does nothing,
   * and a "×" badge removes the tile from the home screen.
   */
  readonly editing: boolean
  /**
   * Whether this tab is opening the tile's app (`useLaunchingEntry`), which
   * keeps the tile pressed. Never so for a bookmark, whose link the browser
   * follows by itself: it can be any page, so Home more often stays on screen
   * (a download, a page a phone opens in its own app), and the page isn't
   * told, as it isn't when that happens to an app's launch page.
   */
  readonly launching: boolean
  /** Opens an app here or in a new tab, per the click (see {@link launchPlaceFor}). */
  readonly launchApp: (setUpApp: SetUpApp, place: LaunchPlace) => void
  /** Takes the entry found by `entryKey` off the home screen; an app stays set up on the server. */
  readonly removeFromHomeScreen: (entryKey: string) => void
}

/**
 * A single home-screen tile: an icon with its name beneath, in the grid a
 * phone's home screen draws, rearranged the way a phone's is.
 * `useSortable` is gated on `editing` via its `disabled` flag — the hook
 * always runs (so it stays inside `DndContext`), but a drag can only start in
 * edit mode. In edit mode the content gently wiggles inside an inner wrapper
 * (so the wiggle composes with, rather than fights, dnd-kit's drag transform
 * on the `<li>`), a click does nothing, and a stationary "×" badge pinned to
 * the corner removes the tile. dnd-kit's pointer sensor only starts a drag
 * past its activation distance, so a plain click still reaches the tile (and
 * the corner badge's `onClick`).
 *
 * In view mode a bookmark is a plain link to its page, with no server call,
 * and an app opens at once: the launch itself says what is wrong. Changes
 * queue, so nothing here waits on one.
 */
const SortableHomeTile = ({
  homeTile,
  editing,
  launching,
  launchApp,
  removeFromHomeScreen,
}: SortableHomeTileProps): JSX.Element => {
  const entryKey = HomeScreen.entryKeyOf(entryOfHomeTile(homeTile))
  const name = tileNameOf(homeTile)
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entryKey, disabled: !editing })
  const style: CSSProperties = {
    // Translate only: the grid's rule gives a scale between rows of unlike
    // height, which would squash the tiles it moves.
    transform: CSS.Translate.toString(transform),
    transition: transition ?? undefined,
  }
  const viewFace = Match.value(homeTile).pipe(
    Match.tag('BookmarkTile', ({ bookmark }) => (
      <a
        href={bookmark.url}
        className={tileStyles['tiles__face']}
        aria-label={bookmarkLabelOf(bookmark)}
        title={bookmarkLabelOf(bookmark)}
        rel="noreferrer"
      >
        <HomeTileFace homeTile={homeTile} />
      </a>
    )),
    Match.tag('AppTile', ({ setUpApp }) => (
      <LaunchLink
        entryKey={entryKey}
        setUpApp={setUpApp}
        launching={launching}
        launchApp={launchApp}
      >
        <HomeTileFace homeTile={homeTile} />
      </LaunchLink>
    )),
    Match.exhaustive
  )
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        tileStyles['tiles__tile'],
        editing ? tileStyles['tiles__tile--editing'] : null,
        isDragging ? tileStyles['tiles__tile--dragging'] : null
      )}
      data-entry-key={entryKey}
    >
      {editing ? (
        <>
          {/* The face is the drag handle, and the remove badge stands beside
           * it, so the sortable's keyboard sensor never takes the badge's
           * Enter or Space. The wiggle lives here, not on the <li>: the drag
           * transform dnd-kit writes to the <li>'s inline style would
           * otherwise be clobbered by the animation's `transform`. Suppress
           * it mid-drag. */}
          <div
            ref={setActivatorNodeRef}
            className={cn(
              tileStyles['tiles__face'],
              !isDragging ? tileStyles['tiles__face--wiggle'] : null
            )}
            {...attributes}
            {...listeners}
            aria-label={tileLabelOf(homeTile)}
            title={tileLabelOf(homeTile)}
          >
            <HomeTileFace homeTile={homeTile} />
          </div>
          <button
            type="button"
            className={tileStyles['tiles__remove']}
            data-action="remove"
            aria-label={`Remove ${name} from home screen`}
            onClick={() => {
              removeFromHomeScreen(entryKey)
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </>
      ) : (
        viewFace
      )}
    </li>
  )
}

export { launchPlaceFor, SortableHomeTile, tileNameOf }
export type { LaunchPlace, SortableHomeTileProps }
