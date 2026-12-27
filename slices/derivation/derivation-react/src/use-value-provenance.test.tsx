import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  Derivation,
  type DerivedObservation,
  SleepPerDay,
} from '@wildflowerhealthio/derivation-core'
import { foundOf, PATIENT_ID, secondsAt } from '@wildflowerhealthio/derivation-core/test-helpers'
import { SmartRuntimeContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { HealthActivity, WatchDevice } from '@wildflowerhealthio/fhir-sync-pebble-core/pkjs'
import { Option, Schema } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { fakeFhirServer } from './fake-fhir-server.test-helpers.ts'
import { DerivationNotice, useValueProvenance, ValueProvenanceReading } from './index.ts'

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
        Read: ({ provenance }) => (Option.isSome(provenance) ? 'found' : 'none'),
      })}
    </p>
  )
}

afterEach(() => {
  cleanup()
})

describe('useValueProvenance', () => {
  it('should read the Provenance again once Generate has saved the value', async () => {
    const server = fakeFhirServer()
    server.seed(
      HealthActivity.toObservation(
        {
          coding: HealthActivity.ACTIVITY_CODINGS[HealthActivity.HealthActivityType.Sleep],
          startSeconds: secondsAt(NIGHT_START),
          endSeconds: secondsAt(NIGHT_END),
        },
        PATIENT_ID,
        {
          display: 'pebble_time_2_black (emery, firmware 4.9.0)',
          identifier: { system: WatchDevice.WATCH_TOKEN_SYSTEM, value: 'first-watch' },
        }
      )
    )
    const made = nightsSleep()
    const changedByHand: DerivedObservation.Stored = {
      ...made.observation,
      valueQuantity:
        made.observation.valueQuantity === null
          ? null
          : { ...made.observation.valueQuantity, value: 6.5 },
    }
    server.seed(Schema.encodeSync(Observation.Schema)(changedByHand))

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SmartRuntimeContext value={server.runtime}>
          <ProvenanceLine stored={changedByHand} />
          <DerivationNotice derivation={SleepPerDay.derivation} patientId={PATIENT_ID} />
        </SmartRuntimeContext>
      </QueryClientProvider>
    )
    expect(await screen.findByText('none')).toBeDefined()

    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    expect(await screen.findByText('found')).toBeDefined()
  })
})
