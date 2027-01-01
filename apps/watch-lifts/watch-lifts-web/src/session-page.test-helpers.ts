import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { SmartRuntimeContext, smartRuntimeFor } from '@wildflowerhealthio/fhir-r4-react/smart'
import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import {
  type FinishedWorkout,
  PhoneSettings,
  type Session,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { Option } from 'effect'
import { createElement } from 'react'
import { vi } from 'vite-plus/test'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import type { LiftersServer } from './lifters-server.test-helpers.ts'
import { openedPageWith } from './opened-page.test-helpers.ts'
import { SessionPage } from './session-page.tsx'

/** A store that starts from `patientIds` and records each choice kept. */
const chosenLiftersStarting = (
  patientIds: readonly string[]
): ChosenLiftersStore & { readonly remembered: (readonly string[])[] } => {
  const remembered: (readonly string[])[] = []
  return {
    remembered,
    recall: () => patientIds,
    remember: (chosen) => {
      remembered.push(chosen)
    },
  }
}

/** Mounts the session page, signed in to `liftersOn`'s server. */
const mountSessionPage = (
  liftersOn: LiftersServer,
  {
    returnTo = ReturnTarget.DEFAULT,
    chosenLifters = chosenLiftersStarting([]),
    waiting = [],
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    onSaveUnderWayChange = (): void => undefined,
  }: {
    readonly returnTo?: string
    readonly chosenLifters?: ChosenLiftersStore
    readonly waiting?: ReadonlyArray<FinishedWorkout.Waiting>
    /** The client the page's reads are cached in; by default one that keeps nothing fresh and retries nothing. */
    readonly queryClient?: QueryClient
    /** Told whether any save is under way, as `AppRoot` is. */
    readonly onSaveUnderWayChange?: (isSaveUnderWay: boolean) => void
  } = {}
): ReturnType<typeof vi.fn<(url: string) => void>> => {
  const navigate = vi.fn<(url: string) => void>()
  const runtime = smartRuntimeFor(
    stubConnection({ accessToken: Option.some('lifters-token') }),
    liftersOn.server.transport
  )
  render(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        SmartRuntimeContext,
        { value: runtime },
        createElement(SessionPage, {
          openedPage: openedPageWith(returnTo, waiting),
          chosenLifters,
          navigate,
          onSaveUnderWayChange,
        })
      )
    )
  )
  return navigate
}

/**
 * The session `navigate` was last handed past `returnTo`, as the watchapp's
 * PebbleKit JS keeps it: decoded by `PhoneSettings.afterResponse`.
 */
const sessionHandedBack = (
  navigate: ReturnType<typeof vi.fn<(url: string) => void>>,
  returnTo: string = ReturnTarget.DEFAULT
): Session.Type | null =>
  PhoneSettings.afterResponse(
    PhoneSettings.NOTHING_SAVED,
    (navigate.mock.lastCall?.[0] ?? '').slice(returnTo.length)
  ).sent.at(-1) ?? null

export { chosenLiftersStarting, mountSessionPage, sessionHandedBack }
