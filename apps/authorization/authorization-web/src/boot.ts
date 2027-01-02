import {
  isAuthorizationResponse,
  searchWithoutAuthorizationResponse,
  type SignInWindow,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Option } from 'effect'

import type { LandingProps, LandingSignIn } from './landing.tsx'
import {
  promptFromSearch,
  searchAskingToAllowMore,
  searchWithServerUrl,
  serverUrlFromSearch,
} from './server-param.ts'
import { finishSignIn, inAppReturnPath, startSignIn, type ServerSession } from './sign-in.ts'

/** The slice of `window` the boot reads and rewrites; a real `Window` satisfies it. */
interface BootPage extends SignInWindow {
  readonly location: SignInWindow['location'] & Pick<Location, 'pathname' | 'search' | 'assign'>
  readonly history: Pick<History, 'replaceState'>
}

/** What the page shows once booted: the signed-in app, or the landing. */
type Boot =
  | { readonly tag: 'SignedIn'; readonly session: ServerSession }
  | { readonly tag: 'SignedOut'; readonly landing: Omit<LandingProps, 'aboveFooter'> }

/**
 * `route` (an in-app path such as `/approved/abc`) under the served
 * `basepath`, as the address bar needs it.
 *
 * @example underBasepath('/pr-7/', '/approved/abc') // '/pr-7/approved/abc'
 */
const underBasepath = (basepath: string, route: string): string =>
  `${basepath.replace(/\/$/, '')}${route}`

/**
 * The in-app route `pathname` names under `basepath`, when it is a route
 * other than the app root: where a reader who opened a deep link before
 * signing in was headed.
 */
const deepRouteOf = (pathname: string, basepath: string): string | undefined => {
  if (!pathname.startsWith(basepath)) return undefined
  const route = `/${pathname.slice(basepath.length)}`
  return route === '/' ? undefined : route
}

/**
 * The browser's {@link LandingSignIn}: a sign-in from the landing returns to
 * the app root under `basepath`, carrying `returnTo` in the retained sign-in
 * request, and asks the server to show its limited page again when the page's
 * address carries `?prompt=consent`.
 */
const browserLandingSignIn = (
  page: BootPage,
  basepath: string,
  returnTo: string | undefined
): LandingSignIn => ({
  start: (serverUrl) => {
    const prompt = promptFromSearch(page.location.search)
    return startSignIn(
      serverUrl,
      page,
      basepath,
      prompt === undefined ? { returnTo } : { returnTo, prompt }
    )
  },
  rememberServer: (serverUrl) => {
    page.history.replaceState(
      null,
      '',
      `${page.location.pathname}${searchWithServerUrl(page.location.search, serverUrl)}`
    )
  },
  leave: (authorizationUrl) => {
    page.location.assign(authorizationUrl)
  },
})

/**
 * Sign the signed-in page in again to be allowed more: load its own address
 * with `?prompt=consent` added. The load drops the bearer, lands on the
 * landing at the address's `?iss=`, and signs in on arrival, asking the server
 * to show its limited page again ({@link browserLandingSignIn}). A `401`'s
 * plain reload would be answered with the same token where the browser's
 * session holds less than the page asks for and has gone on past that page
 * before.
 */
const signInAgainToAllowMore = (page: {
  readonly location: Pick<Location, 'pathname' | 'search' | 'assign'>
}): void => {
  page.location.assign(`${page.location.pathname}${searchAskingToAllowMore(page.location.search)}`)
}

/**
 * Boot the page: redeem the sign-in this load returned with, if any, and
 * settle the address bar.
 *
 * - **Signed in**: the URL becomes the route the sign-in was started from
 *   (the app root by default) with `?iss=` naming the server, so a reload or a
 *   bookmark signs back in to it. The authorization response leaves the URL
 *   with it: the code is single-use. So does a `?prompt=consent` the sign-in
 *   was started under, which rides that one sign-in.
 * - **Signed out**: a failed return leg takes the authorization response out
 *   of the URL and points `?iss=` back at the server it was to, so the landing
 *   offers it again beside the problem, and does not sign in on arrival. A
 *   deep link opened signed out rides the sign-in as its `returnTo`.
 */
const browserBoot = async (page: BootPage, basepath: string): Promise<Boot> => {
  const returnSearch = page.location.search
  const finished = await finishSignIn(returnSearch, page, basepath)
  if (finished.tag === 'Ok' && Option.isSome(finished.value)) {
    const session = finished.value.value
    page.history.replaceState(
      null,
      '',
      `${underBasepath(basepath, inAppReturnPath(session.returnTo))}${searchWithServerUrl('', session.serverUrl)}`
    )
    return { tag: 'SignedIn', session }
  }

  const bootSignInProblem = finished.tag === 'Failed' ? finished.problem : undefined
  if (isAuthorizationResponse(returnSearch)) {
    const withoutResponse = searchWithoutAuthorizationResponse(returnSearch)
    const failedServerUrl = bootSignInProblem?.serverUrl
    page.history.replaceState(
      null,
      '',
      `${page.location.pathname}${
        failedServerUrl === undefined
          ? withoutResponse
          : searchWithServerUrl(withoutResponse, failedServerUrl)
      }`
    )
  }

  return {
    tag: 'SignedOut',
    landing: {
      arrivalServerUrl: serverUrlFromSearch(page.location.search),
      bootSignInProblem,
      pageIsSecure: page.location.protocol === 'https:',
      signIn: browserLandingSignIn(page, basepath, deepRouteOf(page.location.pathname, basepath)),
    },
  }
}

export { browserBoot, deepRouteOf, signInAgainToAllowMore, underBasepath }
export type { Boot, BootPage }
