import type { MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { medicationRequestWithIdArb } from './medication-request-arbitrary.ts'
import { regimenEndOf, regimenStartOf } from './regimen-period.ts'
import { base, decode } from './test-helpers.ts'

const UTC = DateTime.zoneMakeOffset(0)
const TORONTO = DateTime.zoneUnsafeMakeNamed('America/Toronto')

const at = (iso: string): DateTime.Utc => DateTime.unsafeMake(iso)

/** A request authored on 1 January 2026, overlaid with `overrides` as wire JSON. */
const januaryRequest = (overrides: Record<string, unknown>): MedicationRequest.Type =>
  decode({ ...base, authoredOn: '2026-01-01T00:00:00Z', ...overrides })

describe('regimenStartOf', () => {
  test('is the validity period start, else authoredOn, else null', () => {
    expect(
      regimenStartOf(
        UTC,
        januaryRequest({ dispenseRequest: { validityPeriod: { start: '2026-02-01T00:00:00Z' } } })
      )
    ).toEqual(at('2026-02-01T00:00:00Z'))
    expect(regimenStartOf(UTC, januaryRequest({}))).toEqual(at('2026-01-01T00:00:00Z'))
    expect(regimenStartOf(UTC, januaryRequest({ authoredOn: undefined }))).toBeNull()
  })

  test('starts a regimen dated by a day alone with that day in the zone it is read in', () => {
    const request = januaryRequest({ authoredOn: '2026-01-01' })
    expect([regimenStartOf(UTC, request), regimenStartOf(TORONTO, request)]).toEqual([
      at('2026-01-01T00:00:00Z'),
      at('2026-01-01T05:00:00Z'),
    ])
  })
})

describe('regimenEndOf', () => {
  const januaryFirst = at('2026-01-01T00:00:00Z')

  test('never precedes the regimen start', () => {
    fc.assert(
      fc.property(medicationRequestWithIdArb, (request) => {
        const regimenStart = regimenStartOf(UTC, request)
        if (regimenStart === null) return
        const regimenEnd = regimenEndOf(UTC, request, regimenStart)
        if (regimenEnd === null) return
        expect(regimenEnd.epochMillis).toBeGreaterThanOrEqual(regimenStart.epochMillis)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('is the validity period end before any supply estimate', () => {
    const request = januaryRequest({
      dispenseRequest: {
        validityPeriod: { end: '2026-06-01T00:00:00Z' },
        expectedSupplyDuration: { value: 30, code: 'd' },
      },
    })
    expect(regimenEndOf(UTC, request, januaryFirst)).toEqual(at('2026-06-01T00:00:00Z'))
  })

  test('counts a date-only validity end through that whole day in the zone it is read in', () => {
    const request = januaryRequest({ dispenseRequest: { validityPeriod: { end: '2026-03-31' } } })
    expect([
      regimenEndOf(UTC, request, januaryFirst),
      regimenEndOf(TORONTO, request, januaryFirst),
    ]).toEqual([at('2026-03-31T23:59:59.999Z'), at('2026-04-01T03:59:59.999Z')])
  })

  test('without a validity end, is when the first fill and every repeat have run out', () => {
    const request = januaryRequest({
      dispenseRequest: {
        numberOfRepeatsAllowed: 2,
        expectedSupplyDuration: { value: 30, code: 'd' },
      },
    })
    // Three 30-day fills from 1 January: 90 days.
    expect(regimenEndOf(UTC, request, januaryFirst)).toEqual(at('2026-04-01T00:00:00Z'))
  })

  test('with no stated or estimated end, is open while active and the start otherwise', () => {
    expect(regimenEndOf(UTC, januaryRequest({ status: 'active' }), januaryFirst)).toBeNull()
    for (const status of ['completed', 'stopped', 'on-hold'] as const) {
      expect(regimenEndOf(UTC, januaryRequest({ status }), januaryFirst)).toEqual(januaryFirst)
    }
  })

  test('raises a validity end that precedes the start to the start', () => {
    const request = januaryRequest({
      dispenseRequest: {
        validityPeriod: { start: '2026-05-01T00:00:00Z', end: '2026-04-01T00:00:00Z' },
      },
    })
    expect(regimenEndOf(UTC, request, at('2026-05-01T00:00:00Z'))).toEqual(
      at('2026-05-01T00:00:00Z')
    )
  })
})
