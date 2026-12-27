import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SleepPerDay } from '@wildflowerhealthio/derivation-core'
import { SmartRuntimeContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import { HealthActivity, WatchDevice } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { Array as Arr, DateTime, Schema } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import {
  type FakeFhirServer,
  fakeFhirServer,
  PAGE_SIZE,
  type Put,
} from './fake-fhir-server.test-helpers.ts'
import { VALUES_PER_TRANSACTION } from './generate-plan.ts'
import { DerivationNotice } from './index.ts'

const PATIENT_ID = 'p-1'

const SLEEPING = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep]
const RESTFUL = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep]

/** Unix seconds of a wall time written with its offset. */
const secondsAt = (isoWithOffset: string): number =>
  Math.floor(DateTime.toEpochMillis(DateTime.unsafeMake(isoWithOffset)) / 1000)

/** A span a Pebble's sync writes for {@link PATIENT_ID}, as wire JSON. */
const wireSpanOf = (
  coding: HealthActivity.Coding,
  start: string,
  end: string
): HealthActivity.Observation =>
  HealthActivity.toObservation(
    {
      coding,
      startSeconds: secondsAt(start),
      endSeconds: secondsAt(end),
    },
    PATIENT_ID,
    {
      display: 'pebble_time_2_black (emery, firmware 4.9.0)',
      identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: 'first-watch' },
    }
  )

/** December 2026's day `day`, two digits. */
const decemberDayOf = (day: number): string => `2026-12-${String(day).padStart(2, '0')}`

/**
 * The spans of a night ending on December `day` and a nap that afternoon: a
 * night's sleep, its restful sleep, a daytime sleep and a nap count, four
 * values.
 */
const spansOfDay = (day: number): ReadonlyArray<HealthActivity.Observation> => [
  wireSpanOf(
    SLEEPING,
    `${decemberDayOf(day - 1)}T23:00:00-05:00`,
    `${decemberDayOf(day)}T07:00:00-05:00`
  ),
  wireSpanOf(
    RESTFUL,
    `${decemberDayOf(day)}T01:00:00-05:00`,
    `${decemberDayOf(day)}T03:00:00-05:00`
  ),
  wireSpanOf(
    SLEEPING,
    `${decemberDayOf(day)}T14:00:00-05:00`,
    `${decemberDayOf(day)}T14:30:00-05:00`
  ),
]

/** The values {@link spansOfDay} makes each day. */
const VALUES_PER_DAY = 4

/** A sleeping span the watch has only begun: no end, so it cannot be read. */
const unendedSpan = (): unknown => {
  const { effectivePeriod, ...span } = wireSpanOf(
    SLEEPING,
    '2026-12-25T22:00:00-05:00',
    '2026-12-25T22:30:00-05:00'
  )
  return { ...span, effectivePeriod: { start: effectivePeriod.start } }
}

/** A server holding the spans of December 2nd to `lastDay`'s nights and naps. */
const serverWithDays = (lastDay: number): FakeFhirServer => {
  const server = fakeFhirServer()
  for (const day of Arr.range(2, lastDay)) for (const span of spansOfDay(day)) server.seed(span)
  return server
}

/** The notice for `patientId`'s sleep over `server`, on `queryClient`. */
const noticeFor = (
  server: FakeFhirServer,
  queryClient: QueryClient,
  patientId: string
): JSX.Element => (
  <QueryClientProvider client={queryClient}>
    <SmartRuntimeContext value={server.runtime}>
      <DerivationNotice derivation={SleepPerDay.derivation} patientId={patientId} />
    </SmartRuntimeContext>
  </QueryClientProvider>
)

/** A query client that does not retry, so a failed read shows at once. */
const retryFreeQueryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

/** Render the notice for {@link PATIENT_ID}'s sleep over `server`, on a retry-free client. */
const renderNotice = (
  server: FakeFhirServer
): { readonly container: HTMLElement; readonly queryClient: QueryClient } => {
  const queryClient = retryFreeQueryClient()
  const { container } = render(noticeFor(server, queryClient, PATIENT_ID))
  return { container, queryClient }
}

/** Until every reading the notice has begun has every page in. */
const readingIsIn = (queryClient: QueryClient): Promise<void> =>
  waitFor(() => {
    expect(
      new Set(
        queryClient
          .getQueryCache()
          .getAll()
          .map(({ state }) => state.status)
      )
    ).toEqual(new Set(['success']))
  })

const ProvenanceTarget = Schema.Struct({
  target: Schema.Tuple(Schema.Struct({ reference: Schema.String })),
})

/** A transaction's shape: what it PUTs first, how many Observations, and whether each is followed by its Provenance. */
const shapeOf = (
  puts: ReadonlyArray<Put>
): {
  readonly first: string
  readonly observationCount: number
  readonly eachWithItsProvenance: boolean
} => {
  const [device, ...writes] = puts
  const pairs = Arr.chunksOf(writes, 2)
  return {
    first: device?.url.split('/')[0] ?? '',
    observationCount: pairs.length,
    eachWithItsProvenance: pairs.every(
      ([observation, provenance]) =>
        observation.url.startsWith('Observation/') &&
        provenance !== undefined &&
        provenance.url.startsWith('Provenance/') &&
        Schema.decodeUnknownSync(ProvenanceTarget)(provenance.resource).target[0].reference ===
          observation.url
    ),
  }
}

afterEach(() => {
  cleanup()
})

describe('DerivationNotice', () => {
  it('should show the counts and what could not be read, with a Generate button', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(unendedSpan())

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        `${String(2 * VALUES_PER_DAY)} new values are ready to save to the server.`
      )
    ).toBeDefined()
    expect(screen.getByText('1 record could not be read and is left out.')).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Sleep each day' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDefined()
  })

  it('should write the plan on Generate, then say what was saved', async () => {
    // Arrange
    const server = serverWithDays(3)
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect(
      await screen.findByText(`Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull()
    expect({
      provenances: server.storedOf('Provenance').length,
      devices: server.storedOf('Device').length,
    }).toEqual({ provenances: 2 * VALUES_PER_DAY, devices: 1 })
  })

  it('should render nothing once what is stored is current', async () => {
    // Arrange
    const server = serverWithDays(3)
    renderNotice(server)
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))
    await screen.findByText(`Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    cleanup()

    // Act
    const { container, queryClient } = renderNotice(server)
    await readingIsIn(queryClient)

    // Assert
    expect(container.innerHTML).toBe('')
  })

  it("should not show what Generate saved for one patient once another's is shown", async () => {
    // Arrange
    const server = serverWithDays(3)
    const queryClient = retryFreeQueryClient()
    const { container, rerender } = render(noticeFor(server, queryClient, PATIENT_ID))
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))
    await screen.findByText(`Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)

    // Act
    rerender(noticeFor(server, queryClient, 'p-2'))
    await readingIsIn(queryClient)

    // Assert
    expect(container.innerHTML).toBe('')
  })

  it('should show the error and offer Try again when Generate fails outright', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.crashTransactions()
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain('the client crashed')
    expect({
      saving: screen.queryByText('Saving to the server…'),
      tryAgain: screen.getByRole('button', { name: 'Try again' }).hasAttribute('disabled'),
    }).toEqual({ saving: null, tryAgain: false })
  })

  it('should say the record could not be read, and offer no Generate, when a page fails', async () => {
    // Arrange
    const server = serverWithDays(2 + Math.ceil(PAGE_SIZE / 3))
    server.failLaterPages()

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText('The record could not be read, so nothing is worked out from it.')
    ).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
    expect(server.transactions).toEqual([])
  })

  it('should write in transactions of a bounded size, each Observation beside its Provenance', async () => {
    // Arrange
    const days = Math.ceil((VALUES_PER_TRANSACTION + 1) / VALUES_PER_DAY)
    const valueCount = days * VALUES_PER_DAY
    const server = serverWithDays(1 + days)
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))
    await screen.findByText(`Saved to the server: ${String(valueCount)} new.`)

    // Assert
    expect(server.transactions.map(shapeOf)).toEqual([
      { first: 'Device', observationCount: VALUES_PER_TRANSACTION, eachWithItsProvenance: true },
      {
        first: 'Device',
        observationCount: valueCount - VALUES_PER_TRANSACTION,
        eachWithItsProvenance: true,
      },
    ])
  })

  it('should say where Generate stopped, show what is left, and write it on Try again', async () => {
    // Arrange
    const days = Math.ceil((VALUES_PER_TRANSACTION + 1) / VALUES_PER_DAY)
    const leftCount = days * VALUES_PER_DAY - VALUES_PER_TRANSACTION
    const server = serverWithDays(1 + days)
    server.refuseTransaction(1)
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect(
      await screen.findByText(
        `Stopped part-way: ${String(VALUES_PER_TRANSACTION)} values saved to the server, the rest not.`
      )
    ).toBeDefined()
    expect(
      screen.getByText(`${String(leftCount)} new values are ready to save to the server.`)
    ).toBeDefined()

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    // Assert
    expect(await screen.findByText(`Saved to the server: ${String(leftCount)} new.`)).toBeDefined()
    expect(server.storedOf('Provenance').length).toBe(days * VALUES_PER_DAY)
  })
})
