import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  HomeScreen,
  HomeScreenChangedElsewhere,
  saveHomeScreen,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Data, Effect, Either, Option } from 'effect'

import { useRunAuthed } from '../router-context.ts'
import { HOME_SCREEN_QUERY_KEY, homeScreenQueryOptions } from './home-screen-query.ts'

/** A change to the home screen: the home screen it makes of the one there is. */
type HomeScreenChange = (homeScreen: HomeScreen.Type) => HomeScreen.Type

/** Why a change to the home screen was not saved. */
type HomeScreenSaveFailure = Data.TaggedEnum<{
  /** The home screen changed elsewhere since it was read; it has been read again. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChangedElsewhere: Record<never, never>
  /** The stored home screen can't be read, so no change can be made to it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unreadable: Record<never, never>
  /** The save failed: what `runAuthed` rejected with. */
  Failed: { readonly failure: unknown }
}>
const HomeScreenSaveFailure = Data.taggedEnum<HomeScreenSaveFailure>()

/** The stored home screen could not be read, so a change to it can't be made. */
class HomeScreenUnreadable extends Data.TaggedError('HomeScreenUnreadable') {}

/** What {@link useHomeScreenChanges} gives a page. */
interface HomeScreenChanges {
  /**
   * Makes `change` to the home screen as last read, shows it at once, and
   * saves it; `onSaved` runs once it is saved. A change that changes nothing
   * is not written. A change that isn't saved is taken back, and
   * {@link saveFailure} says why.
   */
  readonly changeHomeScreen: (change: HomeScreenChange, onSaved?: () => void) => void
  /** Whether a change is being saved, which every other change waits on. */
  readonly isSaving: boolean
  /** Why the last change was not saved, until the next one. */
  readonly saveFailure: Option.Option<HomeScreenSaveFailure>
}

/** Why `failure`, what a save rejected with, means the change was not saved. */
const saveFailureOf = (failure: unknown): HomeScreenSaveFailure => {
  const cause = unwrapFiberFailure(failure)
  if (cause instanceof HomeScreenChangedElsewhere) return HomeScreenSaveFailure.ChangedElsewhere()
  if (cause instanceof HomeScreenUnreadable) return HomeScreenSaveFailure.Unreadable()
  return HomeScreenSaveFailure.Failed({ failure })
}

/** `storedHomeScreen` showing `homeScreen`, before the server has it. */
const showing =
  (homeScreen: HomeScreen.Type) =>
  (storedHomeScreen: StoredHomeScreen): StoredHomeScreen => ({
    ...storedHomeScreen,
    homeScreen: Either.right(homeScreen),
  })

/**
 * Changing the home screen, one change at a time, each one write: over the
 * version last read (`If-Match`), or as the first when the server holds
 * none. A change shows at once and is taken back if it isn't saved; when the
 * home screen changed elsewhere meanwhile, it is read again, so the Owner
 * sees the newer one and can make the change again.
 */
const useHomeScreenChanges = (): HomeScreenChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (change: HomeScreenChange): Promise<Option.Option<StoredHomeScreen>> => {
      const current = await queryClient.query({
        ...homeScreenQueryOptions(runAuthed),
        staleTime: 'static',
      })
      const homeScreenRead = Option.match(current, {
        onNone: () => Either.right(HomeScreen.make([])),
        onSome: ({ homeScreen }) => homeScreen,
      })
      return runAuthed(
        Effect.gen(function* () {
          const homeScreen = yield* Either.mapLeft(homeScreenRead, () => new HomeScreenUnreadable())
          const changed = change(homeScreen)
          if (changed === homeScreen) return current
          queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.map(current, showing(changed)))
          return Option.some(yield* saveHomeScreen(current, changed))
        })
      )
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
      return { before: queryClient.getQueryData(HOME_SCREEN_QUERY_KEY) }
    },
    onSuccess: (storedHomeScreen) => {
      queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, storedHomeScreen)
    },
    onError: async (failure, _change, context) => {
      queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, context?.before)
      if (HomeScreenSaveFailure.$is('ChangedElsewhere')(saveFailureOf(failure))) {
        await queryClient.invalidateQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
      }
    },
  })
  return {
    changeHomeScreen: (change, onSaved) => {
      mutation.mutate(change, { onSuccess: () => onSaved?.() })
    },
    isSaving: mutation.isPending,
    saveFailure: Option.fromNullable(mutation.error).pipe(Option.map(saveFailureOf)),
  }
}

export { HomeScreenSaveFailure, useHomeScreenChanges }
export type { HomeScreenChange, HomeScreenChanges }
