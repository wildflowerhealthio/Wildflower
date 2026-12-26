import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  IncomingResource,
  type FileSetRecord,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  Suggestion,
  OnePerRecord,
} from '../../domain/index.ts'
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

/**
 * `entries` resolved, each that merges into a server record with that
 * record's write as `writes` gives it by index; a record saved as new writes
 * its own new record.
 */
const resolutionOf = (
  entries: readonly PlanEntry.Type[],
  writes: readonly (FhirResourceWithId | null)[]
): PlanResolution.Type =>
  OnePerRecord.fromValues(
    entries.map((entry, index) =>
      PlanResolution.makeResolvedRecord(
        PlanResolution.makeLandedRecord(
          entry,
          Option.none(),
          HashMap.empty(),
          IncomingResource.resourceOf(entry)
        ),
        Option.fromNullable(writes[index])
      )
    )
  )

/** `write`'s resources by literal reference, or how many records block it. */
const summaryOf = (write: ImportWrite.Type): unknown =>
  ImportWrite.match(write, {
    Ready: ({ resources }) => ({ ready: resources.map(literalReferenceOf) }),
    Blocked: ({ undecided }) => ({ blocked: undecided.length }),
  })

const tyraWithGender = stored({ ...tyraWire('tyra', { gender: 'female' }), id: 'p-1' })

describe('ImportWrite.of', () => {
  it('should block the write on every record with no choice, in plan order', () => {
    // Arrange
    const undecided = (fileSetRecords: readonly FileSetRecord.Type[]): PlanEntry.Type =>
      entryOf(fileSetRecords, {
        choice: Option.none(),
        reason: Suggestion.SeveralIdentityMatches(),
      })
    const [, prescriptionEntry] = samplePlan().entries
    const entries = [
      undecided([tyraA]),
      ...(prescriptionEntry === undefined ? [] : [prescriptionEntry]),
      undecided([drBrown]),
    ]

    // Act
    const write = ImportWrite.of(resolutionOf(entries, []))

    // Assert
    expect(
      ImportWrite.match(write, {
        Ready: () => [],
        Blocked: ({ undecided: keys }) => keys,
      })
    ).toEqual([RecordKeyed.keyOf(tyraA), RecordKeyed.keyOf(drBrown)])
  })

  it('should write each resource once, in plan order, a server record two records share once', () => {
    // Arrange
    const { entries } = samplePlan()
    const [, prescription] = entries
    if (prescription === undefined) throw new Error('The sample plan has three records')

    // Act
    const write = ImportWrite.of(resolutionOf(entries, [tyraWithGender, null, tyraWithGender]))

    // Assert
    expect(summaryOf(write)).toEqual({
      ready: ['Patient/p-1', `MedicationRequest/${prescription.idIfSavedAsNew}`],
    })
  })

  it('should throw on two different resources written under one literal reference', () => {
    // Arrange
    const { entries } = samplePlan()
    const tyraWithBirthDate = stored({
      ...tyraWire('tyra', { gender: 'female', birthDate: '1990-01-03' }),
      id: 'p-1',
    })

    // Act
    const write = (): ImportWrite.Type =>
      ImportWrite.of(resolutionOf(entries, [tyraWithGender, null, tyraWithBirthDate]))

    // Assert
    expect(write).toThrow('Two different resources are written under Patient/p-1')
  })

  it('should have nothing to import when no record has a write and none is undecided', () => {
    // Arrange — Tyra and Dr. Brown link to their server records, and the prescription is not added
    const [tyra, prescription, brown] = samplePlan().entries
    if (tyra === undefined || prescription === undefined || brown === undefined)
      throw new Error('The sample plan has three records')
    const entries = [tyra, PlanEntry.withChoice(prescription, RecordChoice.DontAdd()), brown]

    // Act
    const write = ImportWrite.of(resolutionOf(entries, []))

    // Assert
    expect({ write: summaryOf(write), nothing: ImportWrite.isNothingToWrite(write) }).toEqual({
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
    expect(ImportWrite.isNothingToWrite(write)).toBe(false)
  })
})
