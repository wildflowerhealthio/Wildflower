/**
 * What a load of the page does about its server before anything renders:
 * finishes a sign-in it came back from, starts one a launch asks for, or
 * neither, for a reader who is only browsing.
 */

import {
  arrivingSmartLaunchFrom,
  isAuthorizationResponse,
  normalizeServerUrl,
  searchWithoutAuthorizationResponse,
  type SignInWindow,
  SMART_LAUNCH_PARAMS,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Data, Either, Option } from 'effect'

import { finishSignIn, type ServerSession, type SignInProblem, startSignIn } from './sign-in.ts'
import {
  forgetSignedInServer,
  readSignedInServer,
  rememberSignedInServer,
} from './signed-in-server.ts'

/** The slice of `window` a boot reads and rewrites. A real `Window` satisfies it. */
interface BootPage extends SignInWindow {
  readonly location: SignInWindow['location'] &
    Pick<Location, 'pathname' | 'search' | 'hash' | 'assign'>
  readonly history: Pick<History, 'replaceState'>
}

/** What a load found, or that the page is leaving to sign in. */
type Boot = Data.TaggedEnum<{
  /** The page is on its way to the server's sign-in: there is nothing to render. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Leaving: Record<never, never>
  SignedIn: { readonly session: ServerSession }
  /** Nobody is signed in: the public catalog, with why a sign-in failed, if one did. */
  SignedOut: { readonly signInProblem: Option.Option<SignInProblem> }
}>
const Boot = Data.taggedEnum<Boot>()

/** What a load that stays on the page found. */
type SettledBoot = Exclude<Boot, { readonly _tag: 'Leaving' }>

/** What of a page's address names an in-app route. A `Location` satisfies it. */
type RouteAddress = Pick<Location, 'pathname' | 'search' | 'hash'>

/** The in-app route `address` names under `basepath`, fragment included, without the server's own parameters. */
const routeOf = ({ pathname, search, hash }: RouteAddress, basepath: string): string => {
  const params = new URLSearchParams(search)
  for (const name of SMART_LAUNCH_PARAMS) params.delete(name)
  const query = params.toString()
  const path = pathname.startsWith(basepath) ? pathname.slice(basepath.length) : ''
  return `/${path}${query === '' ? '' : `?${query}`}${hash}`
}

/**
 * The path, query and fragment of `returnTo` under `basepath`, or the app's root for one
 * a browser would resolve to another origin (`//elsewhere`, `/\elsewhere`):
 * the request in progress it rode in is only as trusted as `sessionStorage`.
 */
const underBasepath = (basepath: string, returnTo: string | undefined): URL => {
  const root = new URL(basepath, 'https://app.invalid')
  if (returnTo === undefined || !/^\/(?![/\\])/u.test(returnTo)) return root
  const target = new URL(`.${returnTo}`, root)
  return target.origin === root.origin && target.pathname.startsWith(basepath) ? target : root
}

/** The sign-in a load should start by itself: to which server, and with which launch, if any. */
interface SignInToStart {
  readonly serverUrl: string
  readonly launch: string | undefined
}

/**
 * The sign-in `page` should start: the launch it was opened with, or else one
 * to the server this tab was signed in to before a reload.
 */
const signInToStart = (page: BootPage): Option.Option<SignInToStart> =>
  arrivingSmartLaunchFrom(page.location.search).pipe(
    Option.flatMap(({ iss, launch }) =>
      Option.map(Option.fromNullable(normalizeServerUrl(iss)), (serverUrl) => ({
        serverUrl,
        launch,
      }))
    ),
    Option.orElse(() =>
      Option.map(readSignedInServer(page), (serverUrl) => ({ serverUrl, launch: undefined }))
    )
  )

/** Whether booting `page` waits on a server, so there is something to say meanwhile. */
const waitsOnServer = (page: BootPage): boolean =>
  isAuthorizationResponse(page.location.search) || Option.isSome(signInToStart(page))

/**
 * Boots `page`, served from `basepath`.
 *
 * - Back from a sign-in that worked: signed in, at the route it was started
 *   from, and the tab remembers the server.
 * - Back from one that failed: signed out, with why, at the route it was
 *   started from.
 * - Opened with a launch (`?iss=`, and `launch` for one from a launcher), or
 *   reloaded while signed in: leaves to sign in, with the public catalog in its
 *   place in the history, for a reader who comes Back instead.
 * - Otherwise: signed out.
 *
 * Whatever comes of it, the server's parameters leave the URL.
 */
const bootPage = async (page: BootPage, basepath: string): Promise<Boot> => {
  const { pathname, search, hash } = page.location
  const settleAt = (returnTo: string | undefined): void => {
    const settled = underBasepath(basepath, returnTo)
    page.history.replaceState(null, '', `${settled.pathname}${settled.search}${settled.hash}`)
  }
  if (isAuthorizationResponse(search)) {
    const answeredRoute = routeOf(
      { pathname, search: searchWithoutAuthorizationResponse(search), hash },
      basepath
    )
    const finished = await finishSignIn(page, basepath, search)
    return Either.match(finished, {
      onLeft: ({ signInProblem, returnTo }) => {
        settleAt(returnTo ?? answeredRoute)
        return Boot.SignedOut({ signInProblem: Option.some(signInProblem) })
      },
      onRight: Option.match({
        onNone: () => {
          settleAt(answeredRoute)
          return Boot.SignedOut({ signInProblem: Option.none() })
        },
        onSome: ({ session, returnTo }) => {
          settleAt(returnTo)
          rememberSignedInServer(page, session.serverUrl)
          return Boot.SignedIn({ session })
        },
      }),
    })
  }

  const returnTo = routeOf(page.location, basepath)
  const toStart = signInToStart(page)
  if (Option.isNone(toStart)) {
    settleAt(returnTo)
    return Boot.SignedOut({ signInProblem: Option.none() })
  }
  const { serverUrl, launch } = toStart.value
  forgetSignedInServer(page)
  const started = await startSignIn(page, basepath, serverUrl, { launch, returnTo })
  settleAt(returnTo)
  return Either.match(started, {
    onLeft: (reason) =>
      Boot.SignedOut({
        signInProblem: Option.some({ reason, serverUrl: Option.some(serverUrl) }),
      }),
    onRight: (signInUrl) => {
      page.location.assign(signInUrl)
      return Boot.Leaving()
    },
  })
}

export { Boot, bootPage, routeOf, waitsOnServer }
export type { BootPage, SettledBoot }
