// oxlint-disable import/max-dependencies -- a tile composes its entry, its app's icon and standing, launching and the walkthrough's anchor
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { CatalogAppStanding } from '@wildflowerhealthio/app-catalog-core-js/registration'
import { type CatalogReading, findListedApp, HomeScreen } from '@wildflowerhealthio/apps-core-js'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { Data, Match, Option } from 'effect'
import { type CSSProperties, type JSX, type MouseEvent, type ReactNode, useId } from 'react'

import type { CatalogAppChange, CatalogEntry } from '../../../catalog-apps/catalog-app-changes.ts'
import { CatalogAppIcon } from '../../../catalog-apps/catalog-app-icon.tsx'
import { readingMessageOf } from '../../../catalog-apps/catalog-app-notes.ts'
import { unavailableAppNameOf } from '../../../home-screen/unavailable-app-name.ts'
import { appTileAnchor } from './-home-walkthrough.ts'
import { type LaunchableApp, launchableAppOf } from './-launch.ts'
import tileStyles from '../../../styles/app-tiles.module.css'

/** One home-screen entry as its tile shows it. */
type HomeTile = Data.TaggedEnum<{
  /** A web page the Owner put on the home screen: a plain link. */
  BookmarkTile: { readonly bookmark: HomeScreen.Bookmark }
  /** A catalog app no catalog the launcher reads lists now: it can only be removed. */
  UnavailableTile: { readonly catalogApp: HomeScreen.CatalogApp }
  /** A catalog app its catalog lists: it opens, or asks to be added once known not to be. */
  CatalogAppTile: {
    readonly catalogApp: HomeScreen.CatalogApp
    readonly catalogEntry: CatalogEntry
  }
}>
const HomeTile = Data.taggedEnum<HomeTile>()

/** The tile of `entry`, its catalog app looked up in `catalogReadings`. */
const makeHomeTile = (
  catalogReadings: readonly CatalogReading[],
  entry: HomeScreen.KnownEntry
): HomeTile =>
  Match.value(entry).pipe(
    Match.when({ type: 'bookmark' }, (bookmark) => HomeTile.BookmarkTile({ bookmark })),
    Match.when({ type: 'catalog-app' }, (catalogApp) =>
      findListedApp(catalogReadings, catalogApp).pipe(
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
const entryOfTile: (tile: HomeTile) => HomeScreen.KnownEntry = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark,
  UnavailableTile: ({ catalogApp }) => catalogApp,
  CatalogAppTile: ({ catalogApp }) => catalogApp,
})

/** What a tile is called, in its text. */
const tileNameOf: (tile: HomeTile) => string = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark.name,
  UnavailableTile: ({ catalogApp }) => unavailableAppNameOf(catalogApp),
  CatalogAppTile: ({ catalogEntry }) => catalogEntry.app.name,
})

/**
 * What a tile is named by for a screen reader, in its remove button and as
 * a sortable item: an app no catalog lists by its last-known name, or, with
 * none, by its place on the home screen (`position`, from 1), so no two
 * share a name.
 */
const spokenNameOf = (tile: HomeTile, position: number): string =>
  HomeTile.$match(tile, {
    BookmarkTile: ({ bookmark }) => bookmark.name,
    UnavailableTile: ({ catalogApp }) =>
      Option.getOrElse(catalogApp.name, () => `the unlisted app in place ${position}`),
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

/** The line under a tile's name: what it is (a bookmark's subtitle, an app's short description), or a note on where its app stands. */
type TileLine = Data.TaggedEnum<{
  Description: { readonly text: string }
  Note: { readonly text: string }
}>
const TileLine = Data.taggedEnum<TileLine>()

/** A tile's icon, name, and the line under it, if any, under `lineId` for a control it describes. */
const TileFace = ({
  iconUrl,
  name,
  line,
  lineId,
}: {
  readonly iconUrl: Option.Option<string>
  readonly name: string
  readonly line: Option.Option<TileLine>
  readonly lineId?: string
}): JSX.Element => (
  <>
    <CatalogAppIcon iconUrl={iconUrl} />
    <span className={tileStyles['app-tile__head']}>
      <span className={cn(tileStyles['app-tile__name'], 'text-body-2')}>{name}</span>
      {line.pipe(
        Option.map(({ _tag, text }) => (
          <span
            key="line"
            id={lineId}
            className={cn(
              tileStyles['app-tile__note'],
              // A description is cut at two lines; a note is read in full.
              _tag === 'Description' ? tileStyles['app-tile__note--clamped'] : null
            )}
          >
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
 * A catalog app's launch target: a real link to the app's launch route, by
 * its entry's key, so it behaves like any link — hover shows where it goes,
 * and right-click → "Open in new tab" works through the route. Clicks the
 * page can serve itself (see {@link launchPlaceFor}) are taken over, so the
 * launch rides this page's session instead of a fresh tab signing in first.
 */
const LaunchLink = ({
  entryKey,
  launchableApp,
  launchApp,
  describedBy,
  children,
}: {
  readonly entryKey: string
  readonly launchableApp: LaunchableApp
  readonly launchApp: (launchableApp: LaunchableApp, place: LaunchPlace) => void
  /** The id of what describes the app, heard after its name. */
  readonly describedBy: string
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
      params={{ id: entryKey }}
      className={faceClassName(true)}
      // Named for the app alone; its description is heard after, as a description.
      aria-label={launchableApp.app.name}
      aria-describedby={describedBy}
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
  readonly entryKey: string
  readonly catalogEntry: CatalogEntry
  readonly standing: UseQueryResult<CatalogAppStanding>
  readonly launchApp: (launchableApp: LaunchableApp, place: LaunchPlace) => void
  /** An add or remove is in flight: no tile asks to add meanwhile, one change at a time. */
  readonly isChanging: boolean
  readonly askToAddApp: (change: CatalogAppChange) => void
}

/**
 * A listed catalog app's tile. It opens the app at once, whatever is known
 * of where it stands: the launch itself says what is wrong. Once its
 * standing is known to be not added (or added outside the catalog), a tap
 * asks to add it, unless another add or remove is in flight; once known that it can't be added here, it says so and a
 * tap does nothing. A standing read again keeps the last one meanwhile.
 */
const CatalogAppTileFace = ({
  entryKey,
  catalogEntry,
  standing,
  launchApp,
  isChanging,
  askToAddApp,
}: CatalogAppTileFaceProps): JSX.Element => {
  const { app } = catalogEntry
  const lineId = useId()
  const face = (note: Option.Option<string>): JSX.Element => (
    <TileFace
      iconUrl={Option.some(app.iconUrl)}
      name={app.name}
      lineId={lineId}
      line={Option.some(
        Option.match(note, {
          onNone: () => TileLine.Description({ text: app.descriptionShort }),
          onSome: (text) => TileLine.Note({ text }),
        })
      )}
    />
  )
  const stillFace = (line: string): JSX.Element => (
    <div className={faceClassName(false)} {...walkthroughAnchor(appTileAnchor(app.id))}>
      {face(Option.some(line))}
    </div>
  )
  const launchFace = (): JSX.Element =>
    launchableAppOf(app).pipe(
      Option.map((launchableApp) => (
        <LaunchLink
          key="launch"
          entryKey={entryKey}
          launchableApp={launchableApp}
          launchApp={launchApp}
          describedBy={lineId}
        >
          {face(Option.none())}
        </LaunchLink>
      )),
      Option.getOrElse(() => stillFace('This app can’t be opened from the launcher.'))
    )
  const addFace = (
    clientMetadata: CatalogAppChange['clientMetadata'],
    line: string
  ): JSX.Element => (
    <button
      type="button"
      className={faceClassName(true)}
      aria-label={`Add ${app.name}`}
      disabled={isChanging}
      onClick={() => {
        askToAddApp({ ...catalogEntry, clientMetadata })
      }}
      {...walkthroughAnchor(appTileAnchor(app.id))}
    >
      {face(Option.some(line))}
    </button>
  )
  return Option.fromNullable(standing.data).pipe(
    Option.map((knownStanding) =>
      Match.value(knownStanding).pipe(
        Match.tag('Added', launchFace),
        Match.tag('NotAdded', ({ clientMetadata }) =>
          addFace(clientMetadata, 'Not added to your server yet. Tap to add it.')
        ),
        // Browse's words for the same standing, so the two pages agree.
        Match.tag('AddedOutsideCatalog', ({ clientMetadata }) =>
          addFace(
            clientMetadata,
            'On your server already, added outside this catalog. Tap to add it here.'
          )
        ),
        Match.orElse(() =>
          stillFace(
            Option.getOrElse(
              readingMessageOf(standing),
              () => 'This app can’t be opened from the launcher.'
            )
          )
        )
      )
    ),
    Option.getOrElse(launchFace)
  )
}

/** Props for {@link SortableHomeTile}. */
interface SortableHomeTileProps {
  readonly tile: HomeTile
  /** The tile's place on the home screen, from 1. */
  readonly position: number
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
  /** An add or remove of a catalog app is in flight. */
  readonly isChanging: boolean
  /** Asks the Owner to confirm adding the tile's app to the server. */
  readonly askToAddApp: (change: CatalogAppChange) => void
  /** Takes the entry found by `entryKey` off the home screen; an app stays added to the server. */
  readonly removeFromHomeScreen: (entryKey: string) => void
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
 * any more says so, with Remove. Changes queue, so nothing here waits on one.
 */
const SortableHomeTile = ({
  tile,
  position,
  standing,
  editing,
  launchApp,
  isChanging,
  askToAddApp,
  removeFromHomeScreen,
}: SortableHomeTileProps): JSX.Element => {
  const entryKey = HomeScreen.entryKeyOf(entryOfTile(tile))
  const name = tileNameOf(tile)
  const spokenName = spokenNameOf(tile, position)
  const removalLabel = `Remove ${spokenName} from home screen`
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
    transform: CSS.Transform.toString(transform),
    transition: transition ?? undefined,
  }
  const viewFace = Match.value(tile).pipe(
    Match.tag('BookmarkTile', ({ bookmark }) => (
      <a href={bookmark.url} className={faceClassName(true)} rel="noreferrer">
        <TileFace
          iconUrl={Option.none()}
          name={bookmark.name}
          line={Option.map(bookmark.subtitle, (text) => TileLine.Description({ text }))}
        />
      </a>
    )),
    Match.tag('UnavailableTile', () => (
      <div className={faceClassName(false)}>
        <TileFace iconUrl={Option.none()} name={name} line={Option.none()} />
        <button
          type="button"
          className="button-3 outline accent-red"
          data-action="remove"
          aria-label={removalLabel}
          onClick={() => {
            removeFromHomeScreen(entryKey)
          }}
        >
          Remove
        </button>
      </div>
    )),
    Match.tag('CatalogAppTile', ({ catalogEntry }) =>
      standing.pipe(
        Option.map((catalogAppStanding) => (
          <CatalogAppTileFace
            key="catalog-app"
            entryKey={entryKey}
            catalogEntry={catalogEntry}
            standing={catalogAppStanding}
            launchApp={launchApp}
            isChanging={isChanging}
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
      line={HomeTile.$match(tile, {
        BookmarkTile: ({ bookmark }) =>
          Option.map(bookmark.subtitle, (text) => TileLine.Description({ text })),
        CatalogAppTile: ({ catalogEntry }) =>
          Option.some(TileLine.Description({ text: catalogEntry.app.descriptionShort })),
        UnavailableTile: () => Option.none(),
      })}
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
              faceClassName(false),
              tileStyles['app-tile__handle'],
              !isDragging ? tileStyles['app-tile--wiggle'] : null
            )}
            {...attributes}
            {...listeners}
            aria-label={spokenName}
          >
            {editFace}
          </div>
          <button
            type="button"
            className={tileStyles['app-tile__remove']}
            data-action="remove"
            aria-label={removalLabel}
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

export { entryOfTile, HomeTile, launchPlaceFor, makeHomeTile, SortableHomeTile, spokenNameOf }
export type { LaunchPlace, SortableHomeTileProps }
