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
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Data, Either, Option, pipe } from 'effect'

import { finishSignIn, type ServerSession, type SignInProblem, startSignIn } from './sign-in.ts'

/** The query parameter naming the server, as a SMART launch names it. */
const ISS_PARAM = 'iss'

/** The slice of `window` a boot reads and rewrites. A real `Window` satisfies it. */
interface BootPage extends SignInWindow {
  readonly location: SignInWindow['location'] & Pick<Location, 'pathname' | 'search' | 'assign'>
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

/** `search` with `?iss=` naming `serverUrl` and no `launch`, which is spent once used. */
const searchNamingServer = (search: string, serverUrl: string): string => {
  const params = new URLSearchParams(search)
  params.delete('launch')
  params.set(ISS_PARAM, serverUrl)
  return `?${params.toString()}`
}

/** The in-app route `pathname` and `search` name under `basepath`, without the server's own parameters. */
const routeOf = (pathname: string, search: string, basepath: string): string => {
  const params = new URLSearchParams(search)
  for (const name of [ISS_PARAM, 'launch']) params.delete(name)
  const query = params.toString()
  const path = pathname.startsWith(basepath) ? pathname.slice(basepath.length) : ''
  return `/${path}${query === '' ? '' : `?${query}`}`
}

/**
 * The path and query of `returnTo` under `basepath`, or the app's root for one
 * a browser would resolve to another origin (`//elsewhere`, `/\elsewhere`):
 * the request in progress it rode in is only as trusted as `sessionStorage`.
 */
const underBasepath = (basepath: string, returnTo: string | undefined): URL => {
  const root = new URL(basepath, 'https://app.invalid')
  if (returnTo === undefined || !/^\/(?![/\\])/u.test(returnTo)) return root
  const target = new URL(`.${returnTo}`, root)
  return target.origin === root.origin && target.pathname.startsWith(basepath) ? target : root
}

/**
 * Boots `page`, served from `basepath`.
 *
 * - Back from a sign-in that worked: signed in, at the route it was started
 *   from, with `?iss=` naming the server so a reload signs in again.
 * - Back from one that failed: signed out, with why. The answer leaves the
 *   URL, and so does `?iss=`, so a reload doesn't try again by itself.
 * - Opened with a launch (`?iss=`, and `launch` for one from a launcher):
 *   leaves to sign in to the server it names, with the public catalog in its
 *   place in the history, for a reader who comes Back instead.
 * - Otherwise: signed out.
 */
const bootPage = async (page: BootPage, basepath: string): Promise<Boot> => {
  const { pathname, search } = page.location
  if (isAuthorizationResponse(search)) {
    const finished = await finishSignIn(page, basepath, search)
    return pipe(
      finished,
      Either.match({
        onLeft: (signInProblem) => {
          page.history.replaceState(
            null,
            '',
            `${pathname}${searchWithoutAuthorizationResponse(search)}`
          )
          return Boot.SignedOut({ signInProblem: Option.some(signInProblem) })
        },
        onRight: Option.match({
          onNone: () => Boot.SignedOut({ signInProblem: Option.none() }),
          onSome: ({ session, returnTo }) => {
            const settled = underBasepath(basepath, returnTo)
            page.history.replaceState(
              null,
              '',
              `${settled.pathname}${searchNamingServer(settled.search, session.serverUrl)}`
            )
            return Boot.SignedIn({ session })
          },
        }),
      })
    )
  }

  const arriving = arrivingSmartLaunchFrom(search).pipe(
    Option.flatMap(({ iss, launch }) =>
      Option.map(Option.fromNullable(normalizeServerUrl(iss)), (serverUrl) => ({
        serverUrl,
        launch,
      }))
    )
  )
  if (Option.isNone(arriving)) return Boot.SignedOut({ signInProblem: Option.none() })
  const { serverUrl, launch } = arriving.value
  const returnTo = routeOf(pathname, search, basepath)
  const started = await startSignIn(page, basepath, serverUrl, { launch, returnTo })
  return Either.match(started, {
    onLeft: (reason) => {
      const settled = underBasepath(basepath, returnTo)
      page.history.replaceState(null, '', `${settled.pathname}${settled.search}`)
      return Boot.SignedOut({
        signInProblem: Option.some({ reason, serverUrl: Option.some(serverUrl) }),
      })
    },
    onRight: (signInUrl) => {
      // What Back returns to: the public catalog, not a second sign-in.
      const settled = underBasepath(basepath, returnTo)
      page.history.replaceState(null, '', `${settled.pathname}${settled.search}`)
      page.location.assign(signInUrl)
      return Boot.Leaving()
    },
  })
}

export { Boot, bootPage, ISS_PARAM, routeOf }
export type { BootPage, SettledBoot }
