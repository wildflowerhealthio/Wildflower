import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
import {
  DerivationNotice,
  DerivationPlanReading,
  GENERATE_SAVING_LINE,
  GenerateOffer,
  noticeSaysStaleLine,
  RECORD_READING_AGAIN_LINE,
  useDerivationPlan,
} from './index.ts'

const PATIENT_ID = 'p-1'

/** Another patient on the same server. */
const OTHER_PATIENT_ID = 'p-2'

const SLEEPING = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep]
const RESTFUL = HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.RestfulSleep]

/** Unix seconds of a wall time written with its offset. */
const secondsAt = (isoWithOffset: string): number =>
  Math.floor(DateTime.toEpochMillis(DateTime.unsafeMake(isoWithOffset)) / 1000)

/** A span a Pebble's sync writes for `patientId`, as wire JSON. */
const wireSpanOf = (
  coding: HealthActivity.Coding,
  start: string,
  end: string,
  patientId: string = PATIENT_ID
): HealthActivity.Observation =>
  HealthActivity.toObservation(
    {
      coding,
      startSeconds: secondsAt(start),
      endSeconds: secondsAt(end),
    },
    patientId,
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
const spansOfDay = (
  day: number,
  patientId: string = PATIENT_ID
): ReadonlyArray<HealthActivity.Observation> => [
  wireSpanOf(
    SLEEPING,
    `${decemberDayOf(day - 1)}T23:00:00-05:00`,
    `${decemberDayOf(day)}T07:00:00-05:00`,
    patientId
  ),
  wireSpanOf(
    RESTFUL,
    `${decemberDayOf(day)}T01:00:00-05:00`,
    `${decemberDayOf(day)}T03:00:00-05:00`,
    patientId
  ),
  wireSpanOf(
    SLEEPING,
    `${decemberDayOf(day)}T14:00:00-05:00`,
    `${decemberDayOf(day)}T14:30:00-05:00`,
    patientId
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

/** Store on `server` the spans of `patientId`'s nights and naps from December 2nd to `lastDay`. */
const seedDays = (
  server: FakeFhirServer,
  lastDay: number,
  patientId: string = PATIENT_ID
): void => {
  for (const day of Arr.range(2, lastDay)) {
    for (const span of spansOfDay(day, patientId)) server.seed(span)
  }
}

/** A server holding the spans of December 2nd to `lastDay`'s nights and naps. */
const serverWithDays = (lastDay: number): FakeFhirServer => {
  const server = fakeFhirServer()
  seedDays(server, lastDay)
  return server
}

/**
 * An Observation found by the search for sleep spans that is no FHIR
 * resource a reader can decode: its status is not one FHIR knows.
 */
const undecodableSpanEntry = {
  resourceType: 'Observation',
  id: 'undecodable-span',
  status: 'half-synced',
  code: {
    coding: [
      {
        system: HealthActivity.HEALTH_ACTIVITY_CODING.system,
        code: HealthActivity.HEALTH_ACTIVITY_CODING.code,
      },
    ],
  },
  subject: { reference: `Patient/${PATIENT_ID}` },
}

/** The same, found by the search for stored values: under the rule's first code. */
const undecodableStoredEntry = {
  ...undecodableSpanEntry,
  id: 'undecodable-stored',
  code: { coding: [SleepPerDay.derivation.derivedCodes[0]] },
}

const DerivedObservationFields = Schema.Struct({
  status: Schema.String,
  subject: Schema.Struct({ reference: Schema.String }),
  meta: Schema.optional(
    Schema.Struct({
      tag: Schema.optional(Schema.Array(Schema.Struct({ code: Schema.optional(Schema.String) }))),
    })
  ),
})

/** The derived Observations `server` stores, by status and patient. */
const derivedObservationsOf = (
  server: FakeFhirServer
): ReadonlyArray<{ readonly status: string; readonly subject: string }> =>
  server
    .storedOf('Observation')
    .map((wire) => Schema.decodeUnknownSync(DerivedObservationFields)(wire))
    .filter(({ meta }) => (meta?.tag ?? []).some(({ code }) => code === 'derived'))
    .map(({ status, subject }) => ({ status, subject: subject.reference }))

/** Render the notice for `patientId`, press Generate, and wait for what it saved. */
const generateFor = async (
  server: FakeFhirServer,
  patientId: string,
  savedSentence: string
): Promise<void> => {
  render(noticeFor(server, retryFreeQueryClient(), patientId))
  fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))
  await screen.findByText(savedSentence)
  cleanup()
}

/** The notice for `patientId`'s sleep over `server`, on `queryClient`. */
const noticeFor = (
  server: FakeFhirServer,
  queryClient: QueryClient,
  patientId: string,
  titleShownAbove = false
): JSX.Element => (
  <QueryClientProvider client={queryClient}>
    <SmartRuntimeContext value={server.runtime}>
      <DerivationNotice
        derivation={SleepPerDay.derivation}
        patientId={patientId}
        titleShownAbove={titleShownAbove}
      />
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

/** What {@link useDerivationPlan} says, unkeyed, as a page beside the notice would use it. */
const ReadingOf = ({ patientId }: { readonly patientId: string }): JSX.Element =>
  DerivationPlanReading.$match(useDerivationPlan(SleepPerDay.derivation, patientId), {
    Reading: () => <p>Reading</p>,
    Unreadable: ({ generateProgress }) => <p>{`Unreadable ${generateProgress._tag}`}</p>,
    Read: ({ generateOffer, generateProgress }) => (
      <>
        <p>{`Read ${generateProgress._tag}`}</p>
        {GenerateOffer.$is('Offered')(generateOffer) && (
          <button type="button" onClick={generateOffer.generate}>
            Generate
          </button>
        )}
      </>
    ),
  })

/** {@link ReadingOf} for `patientId`'s sleep over `server`, on `queryClient`. */
const readingFor = (
  server: FakeFhirServer,
  queryClient: QueryClient,
  patientId: string
): JSX.Element => (
  <QueryClientProvider client={queryClient}>
    <SmartRuntimeContext value={server.runtime}>
      <ReadingOf patientId={patientId} />
    </SmartRuntimeContext>
  </QueryClientProvider>
)

/** What {@link noticeSaysStaleLine} says of `patientId`'s reading, beside the notice for it. */
const StaleLineProbe = ({ patientId }: { readonly patientId: string }): JSX.Element => (
  <p data-testid="probe">
    {String(noticeSaysStaleLine(useDerivationPlan(SleepPerDay.derivation, patientId)))}
  </p>
)

/** Whether the notice shows a stale line now, and whether the predicate says it does. */
const staleLineShownAndSaid = (): {
  readonly shown: boolean
  readonly said: boolean
} => ({
  shown: screen
    .queryAllByRole('status')
    .some((line) =>
      [GENERATE_SAVING_LINE, RECORD_READING_AGAIN_LINE].includes(line.textContent ?? '')
    ),
  said: screen.getByTestId('probe').textContent === 'true',
})

afterEach(() => {
  cleanup()
})

describe('DerivationNotice', () => {
  it('should leave its title out, keeping it as its name, when the host shows it above', async () => {
    // Arrange
    const server = serverWithDays(3)

    // Act
    render(noticeFor(server, retryFreeQueryClient(), PATIENT_ID, true))

    // Assert
    const notice = await screen.findByRole('region', { name: 'Sleep each day' })
    expect(
      within(notice).getByText(
        `${String(2 * VALUES_PER_DAY)} new values are not yet saved to the server.`
      )
    ).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Sleep each day' })).toBeNull()
  })

  it('should show the counts and what could not be read, with a Generate button', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(unendedSpan())

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        `${String(2 * VALUES_PER_DAY)} new values are not yet saved to the server.`
      )
    ).toBeDefined()
    expect(
      screen.getByText(
        '1 sleep span from the watch could not be read and is left out, so values that would include it may come out short.'
      )
    ).toBeDefined()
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
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Read again',
    ])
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
        `Saving stopped part-way: ${String(VALUES_PER_TRANSACTION)} values were saved to the server, and the rest could not be confirmed.`
      )
    ).toBeDefined()
    expect(
      screen.getByText(`${String(leftCount)} new values are not yet saved to the server.`)
    ).toBeDefined()

    // Act
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    // Assert
    expect(await screen.findByText(`Saved to the server: ${String(leftCount)} new.`)).toBeDefined()
    expect(server.storedOf('Provenance').length).toBe(days * VALUES_PER_DAY)
  })

  it('should read the record again after a Generate that crashes', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.crashTransactions()
    renderNotice(server)
    const generateButton = await screen.findByRole('button', { name: 'Generate' })
    const searchesBefore = server.searches.length

    // Act
    fireEvent.click(generateButton)

    // Assert
    await screen.findByRole('alert')
    await waitFor(() => {
      expect(server.searches.length).toBeGreaterThan(searchesBefore)
    })
  })

  it('should count the sources it could not read, but offer no Generate, when a source entry is no resource at all', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(undecodableSpanEntry)

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        '1 entry found with the sleep spans from the watch could not be read at all, so nothing can be saved yet: saving without it could shorten or withdraw values.'
      )
    ).toBeDefined()
    expect(
      screen.getByText(`${String(2 * VALUES_PER_DAY)} new values are not yet saved to the server.`)
    ).toBeDefined()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Read again',
    ])
  })

  it("should still offer Generate, and call new values not yet saved, when a stored entry at no value's id is no resource at all", async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(undecodableStoredEntry)

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        `1 entry among the values on the server could not be read. ${String(2 * VALUES_PER_DAY)} new values are not yet saved to the server.`
      )
    ).toBeDefined()
    expect(screen.queryByText(/not found on the server/u)).toBeNull()
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDefined()
  })

  it.each([
    { honoursPatient: true, server: 'honours' },
    { honoursPatient: false, server: 'ignores' },
  ])(
    "should count and write nothing of another patient's when the server $server the patient",
    async ({ honoursPatient }) => {
      // Arrange
      const server = fakeFhirServer({ honoursPatient })
      seedDays(server, 3, OTHER_PATIENT_ID)
      await generateFor(
        server,
        OTHER_PATIENT_ID,
        `Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`
      )
      seedDays(server, 4)
      const transactionsBefore = server.transactions.length

      // Act
      renderNotice(server)
      const plan = await screen.findByText(
        `${String(3 * VALUES_PER_DAY)} new values are not yet saved to the server.`
      )
      const cardText = plan.parentElement?.textContent ?? ''
      fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
      await screen.findByText(`Saved to the server: ${String(3 * VALUES_PER_DAY)} new.`)

      // Assert
      expect({
        showsPlan: cardText.includes('not yet saved'),
        countsAnyUnread: cardText.includes('could not be read'),
      }).toEqual({ showsPlan: true, countsAnyUnread: false })
      expect(
        server.transactions
          .slice(transactionsBefore)
          .flatMap((puts) => puts.map(({ url }) => url.split('/')[0]))
          .filter((resourceType) => resourceType === 'Observation').length
      ).toBe(3 * VALUES_PER_DAY)
      expect(
        Object.fromEntries(
          Object.entries(
            Arr.groupBy(
              derivedObservationsOf(server),
              ({ subject, status }) => `${subject} ${status}`
            )
          ).map(([subjectAndStatus, values]) => [subjectAndStatus, values.length])
        )
      ).toEqual({
        [`Patient/${OTHER_PATIENT_ID} final`]: 2 * VALUES_PER_DAY,
        [`Patient/${PATIENT_ID} final`]: 3 * VALUES_PER_DAY,
      })
    }
  )

  it('should keep a value whose sources are gone as entered in error, then show nothing', async () => {
    // Arrange
    const server = serverWithDays(3)
    await generateFor(server, PATIENT_ID, `Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    for (const span of spansOfDay(3)) server.seed({ ...span, status: 'entered-in-error' })
    renderNotice(server)

    // Act
    expect(
      await screen.findByText(
        `${String(VALUES_PER_DAY)} values on the server are no longer supported by the sleep spans from the watch. Saving keeps them, marked as entered in error.`
      )
    ).toBeDefined()
    expect(screen.queryByText(/not yet saved/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    await screen.findByText(`Saved to the server: ${String(VALUES_PER_DAY)} withdrawn.`)
    cleanup()
    const { container, queryClient } = renderNotice(server)
    await readingIsIn(queryClient)

    // Assert
    expect(
      derivedObservationsOf(server).filter(({ status }) => status === 'entered-in-error').length
    ).toBe(VALUES_PER_DAY)
    expect(container.innerHTML).toBe('')
  })

  it('should still say where Generate stopped when the record cannot be read after it', async () => {
    // Arrange
    const days = Math.ceil((VALUES_PER_TRANSACTION + 1) / VALUES_PER_DAY)
    const server = serverWithDays(1 + days)
    server.refuseTransaction(1)
    server.failSearchesOnceApplied(1)
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect(
      await screen.findByText(
        `Saving stopped part-way: ${String(VALUES_PER_TRANSACTION)} values were saved to the server, and the rest could not be confirmed.`
      )
    ).toBeDefined()
    expect(
      screen.getByText(
        'The record could not be read again after Generate, so what is left to save is not known.'
      )
    ).toBeDefined()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Read again',
    ])
  })

  it('should still say what Generate saved when the record cannot be read after it', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.failSearchesOnceApplied(1)
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect(
      await screen.findByText(`Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    ).toBeDefined()
    expect(
      screen.getByText(
        'The record could not be read again after Generate, so what is left to save is not known.'
      )
    ).toBeDefined()
  })

  it('should claim no write it could not confirm, and say the values are saved once the record shows them', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.loseNextTransactionAnswer()
    renderNotice(server)

    // Act
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    // Assert
    expect(
      await screen.findByText('Saving stopped: nothing could be confirmed as saved to the server.')
    ).toBeDefined()
    expect(await screen.findByText('Every value is now saved to the server.')).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('should count an entry that is no resource at all once, in the line that withholds Generate', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(unendedSpan())
    server.seed(undecodableSpanEntry)

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        '1 sleep span from the watch could not be read and is left out, so values that would include it may come out short.'
      )
    ).toBeDefined()
    expect(
      screen.getByText(
        '1 entry found with the sleep spans from the watch could not be read at all, so nothing can be saved yet: saving without it could shorten or withdraw values.'
      )
    ).toBeDefined()
  })

  it('should read the record again on Read again', async () => {
    // Arrange
    const server = serverWithDays(2 + Math.ceil(PAGE_SIZE / 3))
    server.failLaterPages()
    renderNotice(server)
    const readAgain = await screen.findByRole('button', { name: 'Read again' })
    server.answerEveryPageAgain()

    // Act
    fireEvent.click(readAgain)

    // Assert
    expect(
      await screen.findByText(
        `${String((1 + Math.ceil(PAGE_SIZE / 3)) * VALUES_PER_DAY)} new values are not yet saved to the server.`
      )
    ).toBeDefined()
  })

  it("should not carry one patient's Generate to another's reading when the hook is not keyed", async () => {
    // Arrange
    const server = serverWithDays(3)
    seedDays(server, 3, OTHER_PATIENT_ID)
    const queryClient = retryFreeQueryClient()
    const { rerender } = render(readingFor(server, queryClient, PATIENT_ID))
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))
    await screen.findByText('Read Answered')

    // Act
    rerender(readingFor(server, queryClient, OTHER_PATIENT_ID))

    // Assert
    expect(await screen.findByText('Read NotPressed')).toBeDefined()
    expect(screen.queryByText('Read Answered')).toBeNull()
  })

  it('should offer Read again when sources did not arrive whole, and Generate once they do', async () => {
    // Arrange
    const server = serverWithDays(3)
    server.seed(undecodableSpanEntry)
    renderNotice(server)
    const readAgain = await screen.findByRole('button', { name: 'Read again' })
    server.seed({ ...undecodableSpanEntry, status: 'final' })

    // Act
    fireEvent.click(readAgain)

    // Assert
    expect(await screen.findByRole('button', { name: 'Generate' })).toBeDefined()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Generate'])
  })

  it('should offer no Generate while the record is being read again', async () => {
    // Arrange
    const server = serverWithDays(3)
    const { queryClient } = renderNotice(server)
    await screen.findByRole('button', { name: 'Generate' })
    const releaseSearches = server.holdSearches()

    // Act
    void queryClient.invalidateQueries()

    // Assert
    expect(await screen.findByText('Reading the record again…')).toBeDefined()
    expect(
      screen.getByText(`${String(2 * VALUES_PER_DAY)} new values are not yet saved to the server.`)
    ).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
    releaseSearches()
    expect(await screen.findByRole('button', { name: 'Generate' })).toBeDefined()
  })

  it('should share one Generate among every reading of the same rule and patient', async () => {
    // Arrange
    const server = serverWithDays(3)
    const queryClient = retryFreeQueryClient()
    render(
      <>
        {readingFor(server, queryClient, PATIENT_ID)}
        {readingFor(server, queryClient, PATIENT_ID)}
      </>
    )
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Generate' })).toHaveLength(2)
    })
    const [firstGenerate, secondGenerate] = screen.getAllByRole('button', { name: 'Generate' })

    // Act
    if (firstGenerate !== undefined) fireEvent.click(firstGenerate)
    if (secondGenerate !== undefined) fireEvent.click(secondGenerate)

    // Assert
    await waitFor(() => {
      expect(screen.getAllByText('Read Answered')).toHaveLength(2)
    })
    expect(server.transactions).toHaveLength(1)
  })

  it('should say a value may be withdrawn, not only short, when a left-out source withdraws one', async () => {
    // Arrange
    const server = serverWithDays(3)
    await generateFor(server, PATIENT_ID, `Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    const [night] = spansOfDay(3)
    if (night !== undefined) {
      server.seed({ ...night, effectivePeriod: { start: night.effectivePeriod.start } })
    }

    // Act
    renderNotice(server)

    // Assert
    expect(
      await screen.findByText(
        '1 sleep span from the watch could not be read and is left out, so values that would include it may come out short or be withdrawn.'
      )
    ).toBeDefined()
  })
})

/** How many resources the reading's searches found, and how many it read or left out. */
const FoundCounts = ({ patientId }: { readonly patientId: string }): JSX.Element =>
  DerivationPlanReading.$match(useDerivationPlan(SleepPerDay.derivation, patientId), {
    Reading: () => <p>Reading</p>,
    Unreadable: () => <p>Unreadable</p>,
    Read: ({ sources }) => (
      <p>{`found ${String(sources.found.length)}, read or left out ${String(sources.decoded.length + sources.leftOut.length)}`}</p>
    ),
  })

describe('useDerivationPlan, what the searches found', () => {
  it('should keep every source the searches found, a retracted span the rule no longer reads among them', async () => {
    // Arrange
    const server = serverWithDays(3)
    const [retracted] = spansOfDay(3)
    if (retracted === undefined) throw new Error('a night has spans')
    server.seed({ ...retracted, status: 'entered-in-error' })

    // Act
    render(
      <QueryClientProvider client={retryFreeQueryClient()}>
        <SmartRuntimeContext value={server.runtime}>
          <FoundCounts patientId={PATIENT_ID} />
        </SmartRuntimeContext>
      </QueryClientProvider>
    )

    // Assert
    const spansSeeded = 2 * spansOfDay(2).length
    expect(
      await screen.findByText(
        `found ${String(spansSeeded)}, read or left out ${String(spansSeeded - 1)}`
      )
    ).toBeDefined()
  })
})

describe('noticeSaysStaleLine', () => {
  it('should hold exactly while the notice says it is saving or reading the record again', async () => {
    // Arrange
    const server = serverWithDays(3)
    const queryClient = retryFreeQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <SmartRuntimeContext value={server.runtime}>
          <DerivationNotice derivation={SleepPerDay.derivation} patientId={PATIENT_ID} />
          <StaleLineProbe patientId={PATIENT_ID} />
        </SmartRuntimeContext>
      </QueryClientProvider>
    )
    await screen.findByRole('button', { name: 'Generate' })
    const idle = staleLineShownAndSaid()

    // Act and Assert: read again with values left to save
    const releaseFirst = server.holdSearches()
    void queryClient.invalidateQueries()
    await screen.findByText(RECORD_READING_AGAIN_LINE)
    const readingAgainUnsaved = staleLineShownAndSaid()
    releaseFirst()
    await screen.findByRole('button', { name: 'Generate' })

    // Act and Assert: Generate saves
    const releaseSecond = server.holdSearches()
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))
    await screen.findByText(GENERATE_SAVING_LINE)
    const saving = staleLineShownAndSaid()
    releaseSecond()
    await screen.findByText(`Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    const answered = staleLineShownAndSaid()

    expect({ idle, readingAgainUnsaved, saving, answered }).toEqual({
      idle: { shown: false, said: false },
      readingAgainUnsaved: { shown: true, said: true },
      saving: { shown: true, said: true },
      answered: { shown: false, said: false },
    })
  })

  it('should not hold while a current record is read again, which the notice does not say', async () => {
    // Arrange
    const server = serverWithDays(3)
    await generateFor(server, PATIENT_ID, `Saved to the server: ${String(2 * VALUES_PER_DAY)} new.`)
    const queryClient = retryFreeQueryClient()
    render(
      <QueryClientProvider client={queryClient}>
        <SmartRuntimeContext value={server.runtime}>
          <DerivationNotice derivation={SleepPerDay.derivation} patientId={PATIENT_ID} />
          <StaleLineProbe patientId={PATIENT_ID} />
        </SmartRuntimeContext>
      </QueryClientProvider>
    )
    await readingIsIn(queryClient)
    const releaseSearches = server.holdSearches()

    // Act
    void queryClient.invalidateQueries()

    // Assert
    await waitFor(() => {
      expect(queryClient.isFetching()).toBeGreaterThan(0)
    })
    expect(staleLineShownAndSaid()).toEqual({ shown: false, said: false })
    releaseSearches()
  })
})
