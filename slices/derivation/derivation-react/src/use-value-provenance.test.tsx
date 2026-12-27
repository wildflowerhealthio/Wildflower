import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  Derivation,
  DerivationProvenance,
  type DerivedObservation,
  RuleDevice,
  SleepPerDay,
} from '@wildflowerhealthio/derivation-core'
import { foundOf, PATIENT_ID, secondsAt } from '@wildflowerhealthio/derivation-core/test-helpers'
import { type SmartRuntime, SmartRuntimeContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerJson,
  answerStatus,
  stubSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Observation, Provenance } from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity, WatchDevice } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { DateTime, Option, Schema } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { fakeFhirServer } from './fake-fhir-server.test-helpers.ts'
import {
  DerivationNotice,
  DerivationPlanReading,
  GenerateOffer,
  SavedByReading,
  useDerivationPlan,
  useSavedBy,
  useValueProvenance,
  ValueProvenanceReading,
} from './index.ts'

const NIGHT_START = '2026-12-25T23:00:00-05:00'
const NIGHT_END = '2026-12-26T07:00:00-05:00'

/** The night's sleep the rule makes of one night's span, as read back. */
const nightsSleep = (): DerivedObservation.Made => {
  const [made] = Derivation.run(
    SleepPerDay.derivation,
    Derivation.decodeSources(
      SleepPerDay.derivation,
      PATIENT_ID,
      foundOf([
        {
          activity: 'sleeping',
          startSeconds: secondsAt(NIGHT_START),
          endSeconds: secondsAt(NIGHT_END),
          versionId: '1',
          watchToken: 'first-watch',
          status: 'final',
        },
      ])
    ).decoded,
    Derivation.contextFor(PATIENT_ID)
  )
  if (made === undefined) throw new Error('the night makes a value')
  return made
}

/** Whether the value's Provenance is read: "Reading", "none" or "found". */
const ProvenanceLine = ({
  stored,
}: {
  readonly stored: DerivedObservation.Stored
}): JSX.Element => {
  const reading = useValueProvenance(SleepPerDay.derivation, PATIENT_ID, stored)
  return (
    <p>
      {ValueProvenanceReading.$match(reading, {
        Reading: () => 'Reading',
        Unreadable: () => 'unreadable',
        Read: ({ provenance, isBeingReadAgain }) =>
          `${Option.isSome(provenance) ? 'found' : 'none'}${isBeingReadAgain ? ', being read again' : ''}`,
      })}
    </p>
  )
}

/** What one stored value's `device` names, as a tag: "Reading", "unreadable", or the `SavedBy`'s. */
const SavedByLine = ({ stored }: { readonly stored: DerivedObservation.Stored }): JSX.Element => {
  const reading = useSavedBy(SleepPerDay.derivation, PATIENT_ID, stored)
  return (
    <p>
      {stored.id}:{' '}
      {SavedByReading.$match(reading, {
        Reading: () => 'Reading',
        Unreadable: () => 'unreadable',
        Read: ({ savedBy }) => savedBy._tag,
      })}
    </p>
  )
}

/** Every value the patient's reading holds, as stored, by its id; none before it is read. */
const storedValuesOf = (reading: DerivationPlanReading): ReadonlyArray<DerivedObservation.Stored> =>
  DerivationPlanReading.$is('Read')(reading)
    ? [
        ...reading.plan.updated.map(({ stored }) => stored),
        ...reading.plan.current.map(({ stored }) => stored),
      ]
    : []

/**
 * Each value the plan's reading holds, passed from it as a page passes it:
 * its Provenance and what its `device` names; and Generate and Read again.
 */
const FromThePlan = (): JSX.Element => {
  const reading = useDerivationPlan(SleepPerDay.derivation, PATIENT_ID)
  return (
    <>
      {storedValuesOf(reading).map((stored) => (
        <div key={stored.id}>
          <SavedByLine stored={stored} />
          <ProvenanceLine stored={stored} />
        </div>
      ))}
      {DerivationPlanReading.$is('Read')(reading) &&
        GenerateOffer.$is('Offered')(reading.generateOffer) && (
          <button type="button" onClick={reading.generateOffer.generate}>
            Generate
          </button>
        )}
      {!DerivationPlanReading.$is('Reading')(reading) && (
        <>
          <p>Generate: {reading.generateProgress._tag}</p>
          <button type="button" onClick={reading.readAgain}>
            Read again
          </button>
        </>
      )}
    </>
  )
}

/** A Pebble sleeping span of the patient's, from `start` to `end`, as wire JSON. */
const wireSpanOf = (start: string, end: string): unknown =>
  HealthActivity.toObservation(
    {
      coding: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep],
      startSeconds: secondsAt(start),
      endSeconds: secondsAt(end),
    },
    PATIENT_ID,
    {
      display: 'pebble_time_2_black (emery, firmware 4.9.0)',
      identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: 'first-watch' },
    }
  )

/** Render `node` over `runtime` on a query client that does not retry. */
const renderOver = (runtime: SmartRuntime, node: JSX.Element): void => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SmartRuntimeContext value={runtime}>{node}</SmartRuntimeContext>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
})

describe('useValueProvenance', () => {
  it('should read the Provenance again once Generate has saved the value', async () => {
    const server = fakeFhirServer()
    server.seed(wireSpanOf(NIGHT_START, NIGHT_END))
    const made = nightsSleep()
    const changedByHand: DerivedObservation.Stored = {
      ...made.observation,
      valueQuantity:
        made.observation.valueQuantity === null
          ? null
          : { ...made.observation.valueQuantity, value: 6.5 },
    }
    server.seed(Schema.encodeSync(Observation.Schema)(changedByHand))

    renderOver(
      server.runtime,
      <>
        <ProvenanceLine stored={changedByHand} />
        <DerivationNotice derivation={SleepPerDay.derivation} patientId={PATIENT_ID} />
      </>
    )
    expect(await screen.findByText('none')).toBeDefined()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    expect(await screen.findByText('found')).toBeDefined()
  })

  it('should keep a readable Provenance when the Device cannot be read', async () => {
    const made = nightsSleep()
    const saved = DerivationProvenance.make(
      SleepPerDay.derivation,
      { askedBy: Option.none(), recorded: DateTime.unsafeMake('2026-12-26T13:00:00Z') },
      DerivationProvenance.Write.Created({ made })
    )
    const { runtime } = stubSmartRuntime({
      'Provenance/': answerJson(Schema.encodeSync(Provenance.Schema)(saved)),
      'Device/': answerStatus(500),
    })

    renderOver(
      runtime,
      <>
        <SavedByLine stored={made.observation} />
        <ProvenanceLine stored={made.observation} />
      </>
    )

    expect(await screen.findByText(`${made.observation.id}: unreadable`)).toBeDefined()
    expect(await screen.findByText('found')).toBeDefined()
  })

  it("should read a value's Provenance again when the plan's reading is read again", async () => {
    const server = fakeFhirServer()
    server.seed(wireSpanOf(NIGHT_START, NIGHT_END))
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const made = nightsSleep()
    server.seed(Schema.encodeSync(Observation.Schema)(made.observation))
    const answerReads = server.failReads()

    renderOver(server.runtime, <FromThePlan />)
    expect(await screen.findByText('unreadable')).toBeDefined()

    answerReads()
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }))

    expect(await screen.findByText('none')).toBeDefined()
    expect(await screen.findByText(`${made.observation.id}: Rule`)).toBeDefined()
  })
})

describe('useSavedBy', () => {
  it('should say a value saved with no device, passed from the plan, is the rule once Generate writes it back', async () => {
    const server = fakeFhirServer()
    server.seed(wireSpanOf(NIGHT_START, NIGHT_END))
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const made = nightsSleep()
    server.seed(Schema.encodeSync(Observation.Schema)({ ...made.observation, device: null }))

    renderOver(server.runtime, <FromThePlan />)
    expect(await screen.findByText(`${made.observation.id}: Unnamed`)).toBeDefined()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    expect(await screen.findByText(`${made.observation.id}: Rule`)).toBeDefined()
  })

  it('should read the Device that four values name once', async () => {
    const server = fakeFhirServer()
    server.seed(wireSpanOf(NIGHT_START, NIGHT_END))
    server.seed(wireSpanOf('2026-12-26T14:00:00-05:00', '2026-12-26T14:35:00-05:00'))
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const made = Derivation.run(
      SleepPerDay.derivation,
      Derivation.decodeSources(
        SleepPerDay.derivation,
        PATIENT_ID,
        foundOf([
          {
            activity: 'sleeping',
            startSeconds: secondsAt(NIGHT_START),
            endSeconds: secondsAt(NIGHT_END),
            versionId: '1',
            watchToken: 'first-watch',
            status: 'final',
          },
          {
            activity: 'sleeping',
            startSeconds: secondsAt('2026-12-26T14:00:00-05:00'),
            endSeconds: secondsAt('2026-12-26T14:35:00-05:00'),
            versionId: '1',
            watchToken: 'first-watch',
            status: 'final',
          },
        ])
      ).decoded,
      Derivation.contextFor(PATIENT_ID)
    )
    for (const { observation } of made)
      server.seed(Schema.encodeSync(Observation.Schema)(observation))

    renderOver(server.runtime, <FromThePlan />)

    await waitFor(() => {
      expect(screen.getAllByText(/: Rule$/u)).toHaveLength(4)
    })
    expect(server.reads.filter((url) => url.includes('/Device/'))).toHaveLength(1)
  })
})

describe("Generate's progress", () => {
  it('should be answered once the plan is read again and not before, while reads under it are still held and say so', async () => {
    const server = fakeFhirServer()
    server.seed(wireSpanOf(NIGHT_START, NIGHT_END))
    server.seed(RuleDevice.make(SleepPerDay.derivation))
    const made = nightsSleep()
    server.seed(
      Schema.encodeSync(Observation.Schema)({
        ...made.observation,
        valueQuantity:
          made.observation.valueQuantity === null
            ? null
            : { ...made.observation.valueQuantity, value: 6.5 },
      })
    )
    renderOver(server.runtime, <FromThePlan />)
    expect(await screen.findByText('none')).toBeDefined()
    const releaseReads = server.holdReads()
    const releaseSearches = server.holdSearches()

    fireEvent.click(screen.getByRole('button', { name: 'Generate' }))

    expect(await screen.findByText('Generate: Saving')).toBeDefined()
    expect(await screen.findByText('none, being read again')).toBeDefined()

    releaseSearches()

    expect(await screen.findByText('Generate: Answered')).toBeDefined()
    expect(screen.getByText('none, being read again')).toBeDefined()

    releaseReads()

    expect(await screen.findByText('found')).toBeDefined()
  })
})
