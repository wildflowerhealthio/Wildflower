import {
  queryOptions,
  useQuery,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query'
import {
  hasWhatTheLauncherNeeds,
  readServerSupport,
  signedInFhirBaseUrl,
} from '@wildflowerhealthio/apps-core-js'
import { Effect } from 'effect'

import { type RunAuthed, useRunAuthed } from './router-context.ts'

/** The tab's record that the server at a FHIR base has what the launcher needs. */
const rememberedKeyOf = (fhirBaseUrl: string): string =>
  `launcher-web.server-has-what-the-launcher-needs:${fhirBaseUrl}`

/**
 * Whether the signed-in server has what the launcher needs, from what it
 * advertises (`readServerSupport`). A yes is remembered in the tab's
 * `sessionStorage` for that server, so later pages don't wait on its
 * CapabilityStatement; a no is never remembered, so an updated server is
 * noticed on the next load.
 */
const serverHasWhatTheLauncherNeeds = Effect.gen(function* () {
  const fhirBaseUrl = yield* signedInFhirBaseUrl
  const rememberedKey = rememberedKeyOf(fhirBaseUrl)
  if (yield* Effect.sync(() => window.sessionStorage.getItem(rememberedKey) === 'yes')) return true
  const hasIt = hasWhatTheLauncherNeeds(yield* readServerSupport)
  if (hasIt) yield* Effect.sync(() => window.sessionStorage.setItem(rememberedKey, 'yes'))
  return hasIt
})

/** {@link serverHasWhatTheLauncherNeeds}, read once a page. */
const serverSupportQueryOptions = (
  runAuthed: RunAuthed
): UseQueryOptions<boolean, Error, boolean, readonly ['server-support']> =>
  queryOptions({
    queryKey: ['server-support'] as const,
    queryFn: () => runAuthed(serverHasWhatTheLauncherNeeds),
    staleTime: Infinity,
  })

/**
 * Whether the signed-in server has what the launcher needs, as read so
 * far: what needs it (the first run, and reading the apps set up) waits on
 * it. The stored home screen and its bookmarks don't, past the second
 * Home's loader gives the first read of the apps
 * (`readSetUpAppsWaitingTheFirstTime`).
 */
const useServerHasWhatTheLauncherNeeds = (): UseQueryResult<boolean> =>
  useQuery(serverSupportQueryOptions(useRunAuthed()))

export { serverSupportQueryOptions, useServerHasWhatTheLauncherNeeds }
