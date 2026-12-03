import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as Suggestion from '../../domain/plan/suggestion.ts'
import * as IncomingRecord from '../../domain/records/incoming-record.ts'
import * as PlacedResource from '../../domain/records/placed-resource.ts'
import {
  drBrown,
  entryOf,
  samplePlan,
  stored,
  storedTyra,
  tyraA,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as ImportWrite from './import-write.ts'
import * as PlanResolution from './plan-resolution.ts'

/**
 * Covers the write over a resolved plan: blocked by the records with no
 * choice, ready with each written resource once in plan order, and nothing
 * to import.
 */

/** `entries` resolved, each written as `writes` gives it by index. */
const resolutionOf = (
  entries: readonly PlanEntry.Type[],
  writes: readonly (FhirResourceWithId | null)[]
): PlanResolution.Type =>
  entries.map((entry, index) =>
    PlanResolution.makeRecord(
      { entry, id: Option.none(), resolved: IncomingRecord.resourceOf(entry.record) },
      Option.fromNullable(writes[index])
    )
  )

/** `write`'s resources by literal reference, or how many records block it. */
const summaryOf = (write: ImportWrite.Type): unknown =>
  ImportWrite.match(write, {
    Ready: ({ resources }) => ({ ready: resources.map(literalReferenceOf) }),
    Blocked: ({ undecided }) => ({ blocked: undecided.length }),
  })

const newPrescription = stored({
  resourceType: 'MedicationRequest',
  id: 'rx-new',
  status: 'active',
  intent: 'order',
  medicationCodeableConcept: { text: 'Metformin' },
  subject: { reference: 'Patient/p-1' },
})
const tyraWithGender = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' })

describe('ImportWrite.of', () => {
  it('should block the write on every record with no choice, in plan order', () => {
    // Arrange
    const undecided = (copies: readonly PlacedResource.Type[]): PlanEntry.Type =>
      entryOf(copies, { choice: Option.none(), reason: Suggestion.SeveralIdentifierMatches() })
    const [, prescriptionEntry] = samplePlan().entries
    const entries = [
      undecided([tyraA]),
      ...(prescriptionEntry === undefined ? [] : [prescriptionEntry]),
      undecided([drBrown]),
    ]

    // Act
    const write = ImportWrite.of(resolutionOf(entries, [null, newPrescription]))

    // Assert
    expect(
      ImportWrite.match(write, {
        Ready: () => [],
        Blocked: ({ undecided: keys }) => keys,
      })
    ).toEqual([PlacedResource.recordKeyOf(tyraA), PlacedResource.recordKeyOf(drBrown)])
  })

  it('should write each resource once, in plan order, a server record two records share once', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const write = ImportWrite.of(
      resolutionOf(entries, [tyraWithGender, newPrescription, tyraWithGender])
    )

    // Assert
    expect(summaryOf(write)).toEqual({ ready: ['Patient/p-1', 'MedicationRequest/rx-new'] })
  })

  it('should keep the first of two resources written under one literal reference, where its first record is', () => {
    // Arrange
    const { entries } = samplePlan()
    const tyraWithBirthDate = stored({
      ...tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' }),
      id: 'p-1',
    })

    // Act
    const write = ImportWrite.of(
      resolutionOf(entries, [tyraWithGender, newPrescription, tyraWithBirthDate])
    )

    // Assert
    expect(
      ImportWrite.match(write, { Ready: ({ resources }) => resources, Blocked: () => [] })
    ).toEqual([tyraWithGender, newPrescription])
  })

  it('should have nothing to import when no record has a write and none is undecided', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const write = ImportWrite.of(resolutionOf(entries, []))

    // Assert
    expect({ write: summaryOf(write), nothing: ImportWrite.isNothingToImport(write) }).toEqual({
      write: { ready: [] },
      nothing: true,
    })
  })

  it('should have something to import while any record is written', () => {
    // Arrange
    const { entries } = samplePlan()

    // Act
    const write = ImportWrite.of(resolutionOf(entries, [storedTyra]))

    // Assert
    expect(ImportWrite.isNothingToImport(write)).toBe(false)
  })
})
