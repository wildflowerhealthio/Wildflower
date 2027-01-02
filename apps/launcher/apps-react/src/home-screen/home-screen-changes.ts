import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  type HomeScreen,
  HomeScreenChangedElsewhere,
  HomeScreenText,
  saveHomeScreen,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Data, Effect, type Layer, Option } from 'effect'
import { useState } from 'react'

import { type RuntimeLayer, useRunAuthed } from '../router-context.ts'
import { runFirstRun, runStartNewHomeScreen } from './first-run.ts'
import { HOME_SCREEN_QUERY_KEY, homeScreenQueryOptions } from './home-screen-query.ts'

/** A change to the home screen: the home screen it makes of the one there is. */
type HomeScreenChange = (homeScreen: HomeScreen.Type) => HomeScreen.Type

/**
 * A change to the home screen that reads the server first, so what it reads
 * is never older than the home screen it changes: the home screen it makes
 * of the one there is, once read. It fails never: a read that fails makes
 * no change.
 */
type HomeScreenReadingChange = (
  homeScreen: HomeScreen.Type
) => Effect.Effect<HomeScreen.Type, never, Layer.Layer.Success<RuntimeLayer>>

/** Why a change to the home screen was not saved. */
type HomeScreenSaveFailure = Data.TaggedEnum<{
  /** The home screen changed elsewhere since it was read; it has been read again. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChangedElsewhere: Record<never, never>
  /** A newer launcher wrote the home screen: this build changes nothing of it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FromNewerLauncher: Record<never, never>
  /** An older launcher wrote the home screen: this build shows and changes nothing of it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FromOlderLauncher: Record<never, never>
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
  /**
   * Makes `change`, which reads the server once the home screen it changes
   * is read, as {@link changeHomeScreen} does.
   */
  readonly changeHomeScreenReading: (change: HomeScreenReadingChange) => void
  /**
   * Replaces the home screen with the one a first run writes
   * (`startNewHomeScreen`), queued with the changes, over the home screen
   * as read once its turn comes, or sets up the first when none is stored;
   * it fails as a change does when that is one this build may not change.
   * Unlike a change, it shows only once stored. It clears
   * {@link saveFailure} and {@link resetFailure}, and answers the home
   * screen as stored, or fails with why it wasn't, reading it again, and
   * then {@link resetFailure} says why.
   */
  readonly resetHomeScreen: () => Promise<StoredHomeScreen>
  /**
   * Why this hook's last reset was not saved, until the next change or
   * reset asked through it, or {@link dismissResetFailure}.
   */
  readonly resetFailure: Option.Option<HomeScreenSaveFailure>
  /** Clears {@link resetFailure}, as when the reset is asked for again. */
  readonly dismissResetFailure: () => void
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
    return HomeScreenText.$match(cause.text, {
      Readable: () => HomeScreenSaveFailure.Damaged(),
      FromNewerLauncher: () => HomeScreenSaveFailure.FromNewerLauncher(),
      FromOlderLauncher: () => HomeScreenSaveFailure.FromOlderLauncher(),
      Damaged: () => HomeScreenSaveFailure.Damaged(),
    })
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

/** `change`, which reads nothing, as a change that may read the server. */
const reading =
  (change: HomeScreenChange): HomeScreenReadingChange =>
  (homeScreen) =>
    Effect.succeed(change(homeScreen))

/** The one queue every change to the home screen on a page goes through, in order. */
const HOME_SCREEN_CHANGES = 'home-screen-changes'

/**
 * Changing the home screen, each change one write: over the version last
 * read (`If-Match`), or, when the server holds none yet, after the first-run
 * set-up (`runFirstRun`) has written the default one. Changes from every
 * part of the page queue behind each other, each made to the home screen as
 * the one before left it, so two quick edits both land, and so does a
 * reset queued among them. A change shows at once; one that isn't saved is
 * taken back and the home screen read again, since a write whose answer was
 * lost may still have landed. A reset shows only once stored; one that
 * isn't stored has the home screen read again.
 */
const useHomeScreenChanges = (): HomeScreenChanges => {
  const runAuthed = useRunAuthed()
  const queryClient = useQueryClient()
  const showStored = (storedHomeScreen: StoredHomeScreen): void => {
    queryClient.setQueryData(HOME_SCREEN_QUERY_KEY, Option.some(storedHomeScreen))
  }
  // The home screen as stored once a change's turn comes, no read in flight
  // to land over what the change writes.
  const readHomeScreen = async (): Promise<Option.Option<StoredHomeScreen>> => {
    await queryClient.cancelQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
    return queryClient.query({ ...homeScreenQueryOptions(runAuthed), staleTime: 'static' })
  }
  const mutation = useMutation({
    mutationKey: [HOME_SCREEN_CHANGES],
    scope: { id: HOME_SCREEN_CHANGES },
    mutationFn: async (change: HomeScreenReadingChange): Promise<StoredHomeScreen> => {
      const read = await readHomeScreen()
      const current = Option.isSome(read) ? read.value : await runFirstRun(runAuthed, queryClient)
      showStored(current)
      return runAuthed(
        Effect.gen(function* () {
          const homeScreen = yield* changeableHomeScreenOf(current.text)
          const changed = yield* change(homeScreen)
          if (changed === homeScreen) return current
          showStored({ ...current, text: HomeScreenText.Readable({ homeScreen: changed }) })
          return yield* saveHomeScreen(Option.some(current), changed).pipe(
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
  const reset = useMutation({
    mutationKey: [HOME_SCREEN_CHANGES],
    scope: { id: HOME_SCREEN_CHANGES },
    mutationFn: async (): Promise<StoredHomeScreen> => {
      const read = await readHomeScreen()
      if (Option.isNone(read)) return runFirstRun(runAuthed, queryClient)
      await runAuthed(changeableHomeScreenOf(read.value.text))
      return runStartNewHomeScreen(runAuthed, queryClient, read.value)
    },
    onSuccess: showStored,
    onError: async () => {
      await queryClient.invalidateQueries({ queryKey: HOME_SCREEN_QUERY_KEY })
    },
  })
  const changesInFlight = useIsMutating({ mutationKey: [HOME_SCREEN_CHANGES] })
  // Kept here, not as `reset.error`, so that a change asked for next clears
  // it without detaching the reset's observer, which a reset queued behind
  // that change still needs.
  const [resetFailure, setResetFailure] = useState(Option.none<HomeScreenSaveFailure>())
  // Nothing is set when there is nothing to clear, so a change asked for
  // renders nothing until it shows: the page moves focus on that render.
  const clearResetFailure = (): void => {
    if (Option.isSome(resetFailure)) setResetFailure(Option.none())
  }
  const askForChange = (change: HomeScreenReadingChange): Promise<StoredHomeScreen> => {
    clearResetFailure()
    return mutation.mutateAsync(change)
  }
  return {
    // `mutateAsync`, not `mutate`'s callbacks, so `onSaved` runs even when
    // the change unmounts the part that made it (a bookmark's page, once the
    // bookmark is removed).
    changeHomeScreen: (change, onSaved) => {
      void askForChange(reading(change)).then(
        () => onSaved?.(),
        () => undefined
      )
    },
    changeHomeScreenAsync: (change) => askForChange(reading(change)),
    changeHomeScreenReading: (change) => {
      void askForChange(change).then(
        () => undefined,
        () => undefined
      )
    },
    resetHomeScreen: () => {
      clearResetFailure()
      if (mutation.isError) mutation.reset()
      return reset.mutateAsync().catch((failure: unknown) => {
        setResetFailure(Option.some(saveFailureOf(failure)))
        throw failure
      })
    },
    resetFailure,
    dismissResetFailure: clearResetFailure,
    isSaving: changesInFlight > 0,
    saveFailure: Option.fromNullable(mutation.error).pipe(Option.map(saveFailureOf)),
  }
}

export { HomeScreenSaveFailure, saveFailureOf, useHomeScreenChanges }
export type { HomeScreenChange, HomeScreenChanges, HomeScreenReadingChange }
