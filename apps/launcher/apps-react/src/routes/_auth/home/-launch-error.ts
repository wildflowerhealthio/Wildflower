import { type QueryClient, skipToken, useQuery } from '@tanstack/react-query'
import { SetContext } from '@wildflowerhealthio/apps-core-js/http-api-definition'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import {
  type InsufficientScopeSchema,
  isInsufficientScopeBody,
} from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Data, Match, Option } from 'effect'

import { SERVER_NEEDS_UPDATE_MESSAGE } from '../../../home-screen/server-needs-update.tsx'
import { SET_UP_APPS_UNREAD_MESSAGE } from '../../../set-up-apps/set-up-apps-unread-notice.tsx'

/**
 * Why a launch didn't open its app, as Home shows it. Kept in this page's
 * memory only, under the home-screen entry it is about: the URL carries no
 * more than the entry's key (`?launchError`), so no link can put words on
 * Home that the server didn't say.
 */
type LaunchProblem = Data.TaggedEnum<{
  /** The sign-in lacks a scope: the app's own renderer names it. */
  NotAllowed: { readonly insufficientScope: typeof InsufficientScopeSchema.Type }
  /** A plain sentence, and the server's own words beneath it as detail, when it gave any. */
  Refused: { readonly message: string; readonly serverSaid: Option.Option<string> }
  /** The app isn't set up on the server any more: the server's list of clients is read again. */
  NotSetUp: { readonly appName: string }
}>
const LaunchProblem = Data.taggedEnum<LaunchProblem>()

/** A refusal with no words from the server. */
const refused = (message: string): LaunchProblem =>
  LaunchProblem.Refused({ message, serverSaid: Option.none() })

/**
 * What a launch of a key the home screen doesn't hold shows: one it held
 * once, one it never did, or an app set up on the server but not on it.
 */
const NOT_ON_HOME_SCREEN: LaunchProblem = refused('That app isn’t on your home screen.')

/** What a launch of an app on the home screen that isn't set up on the server shows. */
const APP_NOT_SET_UP: LaunchProblem = refused('That app isn’t set up on your server any more.')

/** What a launch of an app shows while the apps set up on the server couldn't be read. */
const SET_UP_APPS_UNREAD: LaunchProblem = refused(SET_UP_APPS_UNREAD_MESSAGE)

/** What a launch of an app shows on a server that needs an update. */
const SERVER_NEEDS_UPDATE: LaunchProblem = refused(SERVER_NEEDS_UPDATE_MESSAGE)

/** Why launching the app named `appName` failed with `failure`, what `runAuthed` rejected with. */
const makeLaunchProblem = (appName: string, failure: unknown): LaunchProblem =>
  Match.value(unwrapFiberFailure(failure)).pipe(
    Match.when(isInsufficientScopeBody, (insufficientScope) =>
      LaunchProblem.NotAllowed({ insufficientScope })
    ),
    Match.when(Match.instanceOf(SetContext.AppNotRegistered), () =>
      LaunchProblem.NotSetUp({ appName })
    ),
    Match.when(Match.instanceOf(SetContext.SetContextRefused), ({ outcomeText }) =>
      LaunchProblem.Refused({
        message: `Your server wouldn’t open ${appName}.`,
        serverSaid: outcomeText,
      })
    ),
    Match.orElse(() => refused(`Couldn’t open ${appName}. Try again in a moment.`))
  )

/** Where the page keeps the last launch problem of the entry `entryKey`. */
const launchProblemQueryKey = (entryKey: string) => ['launch-problem', entryKey] as const

/** Keeps `problem`, the last launch of the entry `entryKey`'s, in this page's memory. */
const rememberLaunchProblem = (
  queryClient: QueryClient,
  entryKey: string,
  problem: LaunchProblem
): void => {
  queryClient.setQueryData(launchProblemQueryKey(entryKey), problem)
}

/** Forgets the launch problem kept for the entry `entryKey`: dismissed, or mended. */
const forgetLaunchProblem = (queryClient: QueryClient, entryKey: string): void => {
  queryClient.removeQueries({ queryKey: launchProblemQueryKey(entryKey), exact: true })
}

/**
 * The launch problem this page kept for the entry `entryKey`, from
 * `?launchError`; none for no key, or a key it kept nothing for.
 */
const useLaunchProblem = (entryKey: string | undefined): Option.Option<LaunchProblem> => {
  const { data } = useQuery<LaunchProblem>({
    queryKey: launchProblemQueryKey(entryKey ?? ''),
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return Option.fromNullable(entryKey === undefined ? undefined : data)
}

export {
  APP_NOT_SET_UP,
  forgetLaunchProblem,
  LaunchProblem,
  makeLaunchProblem,
  NOT_ON_HOME_SCREEN,
  rememberLaunchProblem,
  SERVER_NEEDS_UPDATE,
  SET_UP_APPS_UNREAD,
  useLaunchProblem,
}
