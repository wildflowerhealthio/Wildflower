import {
  arrivingSmartLaunchFrom,
  normalizeServerUrl,
} from '@wildflowerhealthio/authorization-core/smart-client'
import { Option } from 'effect'

/**
 * The query parameter naming the server the app manages: its SMART issuer, as
 * a SMART launch names it. Every way in carries it — a server's
 * `management_endpoint`, the launcher's Manage access row — and a pick from
 * the connect menu sets it, so a bookmark of the page signs back in to the same
 * server.
 */
const ISS_PARAM = 'iss'

/**
 * The server `search`'s `?iss=` names, in canonical form, or `undefined` when
 * it names none this page would send requests to. An authorization response's
 * own RFC 9207 `iss` is not a server pick, so a return leg names none.
 */
const serverUrlFromSearch = (search: string): string | undefined =>
  Option.getOrUndefined(
    Option.flatMapNullable(arrivingSmartLaunchFrom(search), ({ iss }) => normalizeServerUrl(iss))
  )

/**
 * The query parameter asking the page's sign-in to show the server's limited
 * page again, as OpenID Connect's `prompt=consent`. "Sign in again" in the
 * access page's Start over section sets it, so a browser whose session holds
 * less than a reset takes can ask the Owner to widen it, even after it went on
 * past that page before. It rides one sign-in: the boot writes the address
 * without it once that sign-in returns.
 */
const PROMPT_PARAM = 'prompt'

/**
 * `consent` when `search` carries `?prompt=consent`, for the page's sign-in to
 * ask the server to show its limited page again; `undefined` for any other
 * value or none.
 */
const promptFromSearch = (search: string): 'consent' | undefined =>
  new URLSearchParams(search).get(PROMPT_PARAM) === 'consent' ? 'consent' : undefined

/** `search` with `?prompt=consent` set, every other parameter kept. */
const searchAskingToAllowMore = (search: string): string => {
  const params = new URLSearchParams(search)
  params.set(PROMPT_PARAM, 'consent')
  return `?${params.toString()}`
}

/** `search` with `?iss=` pointed at `serverUrl`, every other parameter kept. */
const searchWithServerUrl = (search: string, serverUrl: string): string => {
  const params = new URLSearchParams(search)
  params.set(ISS_PARAM, serverUrl)
  return `?${params.toString()}`
}

export {
  ISS_PARAM,
  PROMPT_PARAM,
  promptFromSearch,
  searchAskingToAllowMore,
  searchWithServerUrl,
  serverUrlFromSearch,
}
