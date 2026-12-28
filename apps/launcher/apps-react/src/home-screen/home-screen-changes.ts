import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type CatalogReading,
  findListedApp,
  HomeScreen,
  HomeScreenChangedElsewhere,
  HomeScreenText,
  saveHomeScreen,
  setUpHomeScreen,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Data, Effect, Option } from 'effect'

import { catalogReadingsQueryOptions } from '../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../catalog-apps/catalog-sources.ts'
import { useRunAuthed } from '../router-context.ts'
import { HOME_SCREEN_QUERY_KEY, homeScreenQueryOptions } from './home-screen-query.ts'

/** A change to the home screen: the home screen it makes of the one there is. */
type HomeScreenChange = (homeScreen: HomeScreen.Type) => HomeScreen.Type

/** Why a change to the home screen was not saved. */
type HomeScreenSaveFailure = Data.TaggedEnum<{
  /** The home screen changed elsewhere since it was read; it has been read again. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChangedElsewhere: Record<never, never>
  /** A newer launcher wrote the home screen: this build changes nothing of it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FromNewerLauncher: Record<never, never>
  /** The stored home screen is damaged, so no change can be made to it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Damaged: Record<never, never>
  /** The save failed: what `runAuthed` rejected with. */
  Failed: { readonly failure: unknown }
}>
const HomeScreenSaveFailure = Data.taggedEnum<HomeScreenSaveFailure>()

/** The stored home screen's text isn't one this build may change. */
class HomeScreenNotChangeable extends Data.TaggedError('HomeScreenNotChangeable')<{
  readonly text: HomeScreenText
}> {}

/** What {@link useHomeScreenChanges} gives a page. */
interface HomeScreenChanges {
  /**
   * Makes `change` to the home screen, shows it at once, and saves it;
   * `onSaved` runs once it is saved. A change that changes nothing is not
   * written. A change that isn't saved is taken back, the home screen is
   * read again, and {@link saveFailure} says why.
   */
  readonly changeHomeScreen: (change: HomeScreenChange, onSaved?: () => void) => void
  /**
   * Makes `change` as {@link changeHomeScreen} does, answering the home
   * screen as saved, or failing with why it wasn't, for a caller that does
   * something next either way.
   */
  readonly changeHomeScreenAsync: (change: HomeScreenChange) => Promise<StoredHomeScreen>
  /** Whether any change to the home screen is being saved on this page. */
  readonly isSaving: boolean
  /** Why this hook's last change was not saved, until its next one. */
  readonly saveFailure: Option.Option<HomeScreenSaveFailure>
}

/** Why `failure`, what a save rejected with, means the change was not saved. */
const saveFailureOf = (failure: unknown): HomeScreenSaveFailure => {
  const cause = unwrapFiberFailure(failure)
  if (cause instanceof HomeScreenChangedElsewhere) return HomeScreenSaveFailure.ChangedElsewhere()
  if (cause instanceof HomeScreenNotChangeable) {
    return HomeScreenText.$is('FromNewerLauncher')(cause.text)
      ? HomeScreenSaveFailure.FromNewerLauncher()
      : HomeScreenSaveFailure.Damaged()
  }
  return HomeScreenSaveFailure.Failed({ failure })
}

/** The home screen of `text`, when this build may change it. */
const changeableHomeScreenOf = (
  text: HomeScreenText
): Effect.Effect<HomeScreen.Type, HomeScreenNotChangeable> =>
  HomeScreenText.$is('Readable')(text)
    ? Effect.succeed(text.homeScreen)
    : Effect.fail(new HomeScreenNotChangeable({ text }))

/** The one queue every change to the home screen on a page goes through, in order. */
const HOME_SCREEN_CHANGES = 'home-screen-changes'

/**
 * Changing the home screen, each change one write: over the version last
 * read (`If-Match`), or, when the server holds none yet, after the first-run
 * set-up (`setUpHomeScreen`) has written the default one. Changes from every
 * part of the page queue behind each other, each made to the home screen as
 * the one before left it, so two quick edits both land. A change shows at
 * once; one that isn't saved is taken back and the home screen read again,
 * since a write whose answer was lost may still have landed. Each catalog
 * app's last-known name is refreshed from the catalogs read as it is written.
 */
const useHomeScreenChanges = (): HomeScreenChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const nameOf = (catalogApp: HomeScreen.CatalogApp): Option.Option<string> =>
    Option.fromNullable(
      queryClient.getQueryData<readonly CatalogReading[]>(
        catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES).queryKey
      )
    ).pipe(
      Option.flatMap((catalogReadings) => findListedApp(catalogReadings, catalogApp)),
      Option.map(({ name }) => name)
    )
  const showStored = (storedHomeScreen: StoredHomeScreen): void => {
    queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(storedHomeScreen))
  }
  const mutation = useMutation({
    mutationKey: [HOME_SCREEN_CHANGES],
    scope: { id: HOME_SCREEN_CHANGES },
    mutationFn: async (change: HomeScreenChange): Promise<StoredHomeScreen> => {
      await queryClient.cancelQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
      const read = await queryClient.query({
        ...homeScreenQueryOptions(runAuthed),
        staleTime: 'static',
      })
      const current = Option.isSome(read)
        ? read.value
        : (await runAuthed(setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE))).storedHomeScreen
      showStored(current)
      return runAuthed(
        Effect.gen(function* () {
          const homeScreen = yield* changeableHomeScreenOf(current.text)
          const changed = change(homeScreen)
          if (changed === homeScreen) return current
          const named = HomeScreen.withCatalogAppNames(changed, nameOf)
          showStored({ ...current, text: HomeScreenText.Readable({ homeScreen: named }) })
          return yield* saveHomeScreen(Option.some(current), named).pipe(
            Effect.tapError(() => Effect.sync(() => showStored(current)))
          )
        })
      )
    },
    onSuccess: showStored,
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
    },
  })
  const changesInFlight = useIsMutating({ mutationKey: [HOME_SCREEN_CHANGES] })
  return {
    // `mutateAsync`, not `mutate`'s callbacks, so `onSaved` runs even when
    // the change unmounts the part that made it (a bookmark's page, once the
    // bookmark is removed).
    changeHomeScreen: (change, onSaved) => {
      void mutation.mutateAsync(change).then(
        () => onSaved?.(),
        () => undefined
      )
    },
    changeHomeScreenAsync: (change) => mutation.mutateAsync(change),
    isSaving: changesInFlight > 0,
    saveFailure: Option.fromNullable(mutation.error).pipe(Option.map(saveFailureOf)),
  }
}

export { HomeScreenSaveFailure, saveFailureOf, useHomeScreenChanges }
export type { HomeScreenChange, HomeScreenChanges }
