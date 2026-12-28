import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type CatalogAppStanding,
  HomeScreen,
  type CatalogReading,
  listedAppOf,
} from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Data, Match, Option } from 'effect'
import type { CSSProperties, JSX, MouseEvent, ReactNode } from 'react'

import type { CatalogAppChange, CatalogEntry } from '../../../catalog-apps/catalog-app-changes.ts'
import { CatalogAppIcon } from '../../../catalog-apps/catalog-app-icon.tsx'
import { readingMessageOf } from '../../../catalog-apps/catalog-app-notes.ts'
import { appTileAnchor } from './-home-walkthrough.ts'
import { type LaunchableApp, launchableAppOf } from './-launch.ts'
import tileStyles from '../../../styles/app-tiles.module.css'

/** One home-screen entry as its tile shows it. */
type HomeTile = Data.TaggedEnum<{
  /** A web page the Owner put on the home screen: a plain link. */
  BookmarkTile: { readonly bookmark: HomeScreen.Bookmark }
  /** A catalog app no catalog the launcher reads lists now: it can only be removed. */
  UnavailableTile: { readonly catalogApp: HomeScreen.CatalogApp }
  /** A catalog app its catalog lists: where it stands decides what a tap does. */
  CatalogAppTile: {
    readonly catalogApp: HomeScreen.CatalogApp
    readonly catalogEntry: CatalogEntry
  }
}>
const HomeTile = Data.taggedEnum<HomeTile>()

/** The tile of `entry`, its catalog app looked up in `catalogReadings`. */
const homeTileOf = (
  catalogReadings: readonly CatalogReading[],
  entry: HomeScreen.Entry
): HomeTile =>
  Match.value(entry).pipe(
    Match.when({ type: 'bookmark' }, (bookmark) => HomeTile.BookmarkTile({ bookmark })),
    Match.when({ type: 'catalog-app' }, (catalogApp) =>
      listedAppOf(catalogReadings, catalogApp).pipe(
        Option.map((app) =>
          HomeTile.CatalogAppTile({
            catalogApp,
            catalogEntry: { catalogBaseUrl: new URL(catalogApp.catalog), app },
          })
        ),
        Option.getOrElse(() => HomeTile.UnavailableTile({ catalogApp }))
      )
    ),
    Match.exhaustive
  )

/** The home-screen entry `tile` shows. */
const entryOfTile: (tile: HomeTile) => HomeScreen.Entry = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark,
  UnavailableTile: ({ catalogApp }) => catalogApp,
  CatalogAppTile: ({ catalogApp }) => catalogApp,
})

/** What a tile is called, in its text and its buttons' names. */
const tileNameOf: (tile: HomeTile) => string = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark.name,
  UnavailableTile: () => 'An app no longer listed',
  CatalogAppTile: ({ catalogEntry }) => catalogEntry.app.name,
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

/** A tile's icon, name, and the line under it: a bookmark's subtitle, or a note on where its app stands. */
const TileFace = ({
  iconUrl,
  name,
  line,
}: {
  readonly iconUrl: Option.Option<string>
  readonly name: string
  readonly line: Option.Option<ReactNode>
}): JSX.Element => (
  <>
    <CatalogAppIcon iconUrl={iconUrl} />
    <span className={tileStyles['app-tile__head']}>
      <span className={cn(tileStyles['app-tile__name'], 'text-body-2')}>{name}</span>
      {line.pipe(
        Option.map((text) => (
          <span key="line" className={tileStyles['app-tile__note']}>
            {text}
          </span>
        )),
        Option.getOrNull
      )}
    </span>
  </>
)

/** The classes of a tile's face, by whether a tap on it does something. */
const faceClassName = (tappable: boolean): string =>
  cn(
    tileStyles['app-tile__body'],
    tileStyles['app-tile__body--with-icon'],
    tappable ? tileStyles['app-tile__launch'] : null
  )

/**
 * A catalog app's launch target: a real link to the app's launch route, so
 * it behaves like any link — hover shows where it goes, and right-click →
 * "Open in new tab" works through the route. Clicks the page can serve itself
 * (see {@link launchPlaceFor}) are taken over, so the launch rides this
 * page's session instead of a fresh tab signing in first.
 */
const LaunchLink = ({
  launchableApp,
  launchApp,
  children,
}: {
  readonly launchableApp: LaunchableApp
  readonly launchApp: (launchableApp: LaunchableApp, place: LaunchPlace) => void
  readonly children: ReactNode
}): JSX.Element => {
  const takeOver = (event: MouseEvent<HTMLAnchorElement>): void => {
    const place = launchPlaceFor(event)
    if (place === undefined) return
    event.preventDefault()
    launchApp(launchableApp, place)
  }
  return (
    <Link
      to="/home/launch/$id"
      params={{ id: launchableApp.app.id }}
      className={faceClassName(true)}
      rel="nofollow noreferrer"
      onClick={takeOver}
      onAuxClick={takeOver}
      {...walkthroughAnchor(appTileAnchor(launchableApp.app.id))}
    >
      {children}
    </Link>
  )
}

/** Props for {@link CatalogAppTileFace}. */
interface CatalogAppTileFaceProps {
  readonly catalogEntry: CatalogEntry
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly launchApp: (launchableApp: LaunchableApp, place: LaunchPlace) => void
  readonly askToAddApp: (change: CatalogAppChange) => void
}

/**
 * A listed catalog app's tile, by where its app stands: added, it opens the
 * app; not added (or added outside the catalog), a tap asks to add it; while
 * that is being checked, or when it can't be added here, it says so and a tap
 * does nothing. A check that failed leaves it to open, and the launch says
 * what is wrong.
 */
const CatalogAppTileFace = ({
  catalogEntry,
  standing,
  launchApp,
  askToAddApp,
}: CatalogAppTileFaceProps): JSX.Element => {
  const { app } = catalogEntry
  const face = (line: Option.Option<string>): JSX.Element => (
    <TileFace iconUrl={Option.some(app.iconUrl)} name={app.name} line={line} />
  )
  const stillFace = (line: string): JSX.Element => (
    <div className={faceClassName(false)} {...walkthroughAnchor(appTileAnchor(app.id))}>
      {face(Option.some(line))}
    </div>
  )
  const launchFace = (): JSX.Element =>
    launchableAppOf(app).pipe(
      Option.map((launchableApp) => (
        <LaunchLink key="launch" launchableApp={launchableApp} launchApp={launchApp}>
          {face(Option.none())}
        </LaunchLink>
      )),
      Option.getOrElse(() =>
        stillFace('Can’t be opened from here: its catalog entry gives no address to open.')
      )
    )
  const addFace = (clientMetadata: CatalogAppChange['clientMetadata']): JSX.Element => (
    <button
      type="button"
      className={faceClassName(true)}
      aria-label={`Add ${app.name}`}
      onClick={() => {
        askToAddApp({ ...catalogEntry, clientMetadata })
      }}
      {...walkthroughAnchor(appTileAnchor(app.id))}
    >
      {face(Option.some('Not added to your server yet. Tap to add it.'))}
    </button>
  )
  return Match.value(standing).pipe(
    Match.when({ status: 'pending' }, () => stillFace('Checking…')),
    Match.when({ status: 'error' }, launchFace),
    Match.when({ status: 'success' }, ({ data }) =>
      Match.value(data).pipe(
        Match.tag('Added', launchFace),
        Match.tag('NotAdded', 'AddedOutsideCatalog', ({ clientMetadata }) =>
          addFace(clientMetadata)
        ),
        Match.orElse(() =>
          stillFace(
            Option.getOrElse(readingMessageOf(standing), () => 'Can’t be opened from here.')
          )
        )
      )
    ),
    Match.exhaustive
  )
}

/** Props for {@link SortableHomeTile}. */
interface SortableHomeTileProps {
  readonly tile: HomeTile
  /** Where the tile's catalog app stands, for a listed catalog app; none for any other tile. */
  readonly standing: Option.Option<UseQueryResult<CatalogAppStanding>>
  /**
   * Home-screen edit mode. When `false` the tile does what it offers on click
   * and can't be dragged; when `true` dragging is armed, a click does nothing,
   * and a "×" badge removes the tile from the home screen.
   */
  readonly editing: boolean
  /** Opens a catalog app here or in a new tab, per the click (see {@link launchPlaceFor}). */
  readonly launchApp: (launchableApp: LaunchableApp, place: LaunchPlace) => void
  /** Asks the Owner to confirm adding the tile's app to the server. */
  readonly askToAddApp: (change: CatalogAppChange) => void
  /** Takes the entry off the home screen; an app stays added to the server. */
  readonly removeFromHomeScreen: (entryId: string) => void
  /** Whether a change to the home screen is being saved, which removing waits on. */
  readonly isSaving: boolean
}

/**
 * A single home-screen tile, cribbing the iOS home-screen rearrange language.
 * `useSortable` is gated on `editing` via its `disabled` flag — the hook
 * always runs (so it stays inside `DndContext`), but a drag can only start in
 * edit mode. In edit mode the content gently wiggles inside an inner wrapper
 * (so the wiggle composes with, rather than fights, dnd-kit's drag transform
 * on the `<li>`), a click does nothing, and a stationary "×" badge pinned to
 * the corner removes the tile. dnd-kit's pointer sensor only starts a drag
 * past its activation distance, so a plain click still reaches the tile (and
 * the corner badge's `onClick`).
 *
 * In view mode a bookmark is a plain link to its page, with no server call; a
 * catalog app is as {@link CatalogAppTileFace} says; an app no catalog lists
 * any more shows that, with Remove.
 */
const SortableHomeTile = ({
  tile,
  standing,
  editing,
  launchApp,
  askToAddApp,
  removeFromHomeScreen,
  isSaving,
}: SortableHomeTileProps): JSX.Element => {
  const entryId = HomeScreen.entryIdOf(entryOfTile(tile))
  const name = tileNameOf(tile)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: entryId,
    disabled: !editing,
  })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition: transition ?? undefined,
  }
  const removeButton = (
    <button
      type="button"
      className={tileStyles['app-tile__remove']}
      data-action="remove"
      aria-label={`Remove ${name} from home screen`}
      disabled={isSaving}
      onClick={() => {
        removeFromHomeScreen(entryId)
      }}
    >
      <span aria-hidden="true">×</span>
    </button>
  )
  const unavailableFace = (catalogApp: HomeScreen.CatalogApp): JSX.Element => (
    <div className={faceClassName(false)}>
      <TileFace
        iconUrl={Option.none()}
        name={name}
        line={Option.some(`${new URL(catalogApp.catalog).host} no longer lists it.`)}
      />
      {editing ? null : (
        <button
          type="button"
          className="button-3 outline accent-red"
          data-action="remove"
          aria-label={`Remove ${name} from home screen`}
          disabled={isSaving}
          onClick={() => {
            removeFromHomeScreen(entryId)
          }}
        >
          Remove
        </button>
      )}
    </div>
  )
  const viewFace = Match.value(tile).pipe(
    Match.tag('BookmarkTile', ({ bookmark }) => (
      <a href={bookmark.url} className={faceClassName(true)} rel="noreferrer">
        <TileFace iconUrl={Option.none()} name={bookmark.name} line={bookmark.subtitle} />
      </a>
    )),
    Match.tag('UnavailableTile', ({ catalogApp }) => unavailableFace(catalogApp)),
    Match.tag('CatalogAppTile', ({ catalogEntry }) =>
      standing.pipe(
        Option.map((catalogAppStanding) => (
          <CatalogAppTileFace
            key="catalog-app"
            catalogEntry={catalogEntry}
            standing={catalogAppStanding}
            launchApp={launchApp}
            askToAddApp={askToAddApp}
          />
        )),
        Option.getOrNull
      )
    ),
    Match.exhaustive
  )
  const editFace = (
    <TileFace
      iconUrl={
        HomeTile.$is('CatalogAppTile')(tile)
          ? Option.some(tile.catalogEntry.app.iconUrl)
          : Option.none()
      }
      name={name}
      line={HomeTile.$is('BookmarkTile')(tile) ? tile.bookmark.subtitle : Option.none()}
    />
  )
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        tileStyles['app-tile'],
        editing ? tileStyles['app-tile--editing'] : null,
        isDragging ? tileStyles['app-tile--dragging'] : null
      )}
      data-entry-id={entryId}
      {...attributes}
      {...listeners}
    >
      {editing ? (
        <>
          {/* The wiggle lives on this inner wrapper, not the <li>: the drag
           * transform dnd-kit writes to the <li>'s inline style would otherwise
           * be clobbered by the animation's `transform`. Suppress it mid-drag. */}
          <div
            className={cn(
              faceClassName(false),
              !isDragging ? tileStyles['app-tile--wiggle'] : null
            )}
          >
            {editFace}
          </div>
          {removeButton}
        </>
      ) : (
        viewFace
      )}
    </li>
  )
}

export { entryOfTile, HomeTile, homeTileOf, launchPlaceFor, SortableHomeTile }
export type { LaunchPlace, SortableHomeTileProps }
