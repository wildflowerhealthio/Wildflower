import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { currentMedicationsOf, pastMedicationsOf } from './current-medications.ts'
import type { Medication } from './medication.ts'

const RUNS = numRunsFor({ base: 200 })

describe('currentMedicationsOf', () => {
  it('should keep the most recent active prescription of each name, whatever else is on the list', () => {
    expect(
      currentMedicationsOf([
        medication('rx-1', 'Metformin', 'active', '2026-01-01'),
        medication('rx-2', 'Ozempic', 'completed', '2026-05-01'),
        medication('rx-3', 'Metformin', 'active', '2026-06-01'),
        medication('rx-4', 'Metformin', 'stopped', '2026-07-01'),
        medication('rx-5', 'Jardiance', 'active', '2026-02-01'),
      ]).map(({ id }) => id)
    ).toEqual(['rx-3', 'rx-5'])
  })

  it('should name every active medication once, and no other', () => {
    fc.assert(
      fc.property(medicationsArb, (medications) => {
        const current = currentMedicationsOf(medications)
        expect(current.every(({ status }) => status === 'active')).toBe(true)
        expect(namesOf(current)).toEqual(namesOfStatus(medications, 'active'))
      }),
      { numRuns: RUNS }
    )
  })
})

describe('pastMedicationsOf', () => {
  it('should return completed medications not covered by an active prescription', () => {
    expect(
      pastMedicationsOf([
        medication('rx-1', 'Ozempic', 'completed', '2026-05-01'),
        medication('rx-2', 'Metformin', 'active', '2026-08-01'),
      ]).map(({ id }) => id)
    ).toEqual(['rx-1'])
  })

  it('should drop a completed medication whose name has an active prescription', () => {
    // The current Jardiance stands for it; the old completed fill of the same
    // drug would be a redundant duplicate.
    expect(
      pastMedicationsOf([
        medication('rx-old', 'Jardiance', 'completed', '2026-02-01'),
        medication('rx-new', 'Jardiance', 'active', '2026-08-01'),
      ])
    ).toEqual([])
  })

  it('should keep only the most recent of duplicate completed names', () => {
    expect(
      pastMedicationsOf([
        medication('rx-older', 'Ozempic', 'completed', '2026-01-01'),
        medication('rx-newer', 'Ozempic', 'completed', '2026-06-01'),
      ]).map(({ id }) => id)
    ).toEqual(['rx-newer'])
  })

  it('should ignore statuses that are neither active nor completed', () => {
    expect(
      pastMedicationsOf([
        medication('rx-stopped', 'Ramipril', 'stopped', '2026-03-01'),
        medication('rx-cancelled', 'Warfarin', 'cancelled', '2026-03-01'),
      ])
    ).toEqual([])
  })

  it('should name every completed medication once, less the current ones', () => {
    fc.assert(
      fc.property(medicationsArb, (medications) => {
        const currentNames = namesOf(currentMedicationsOf(medications))
        expect(namesOf(pastMedicationsOf(medications))).toEqual(
          namesOfStatus(medications, 'completed').filter((name) => !currentNames.includes(name))
        )
      }),
      { numRuns: RUNS }
    )
  })
})

// Helpers

const medication = (
  id: string,
  displayName: string,
  status: string,
  authoredOn: string
): Medication => ({ id, displayName, status, authoredOn })

const namesOf = (medications: readonly Medication[]): readonly string[] =>
  medications.map(({ displayName }) => displayName)

/** The distinct names among the medications of `status`, in first-appearance order. */
const namesOfStatus = (medications: readonly Medication[], status: string): readonly string[] => [
  ...new Set(namesOf(medications.filter((one) => one.status === status))),
]

/** Medications drawn from small pools, so names collide within and across statuses. */
const medicationsArb: fc.Arbitrary<readonly Medication[]> = fc.array(
  fc.record({
    id: fc.uuid(),
    displayName: fc.constantFrom('Tylenol', 'Advil', 'Warfarin'),
    status: fc.constantFrom('active', 'completed', 'stopped', undefined),
    authoredOn: fc.constantFrom('2020-01-01', '2022-06-15', undefined),
  }),
  { maxLength: 12 }
)
