import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import type * as Contribution from './contribution.ts'
import * as MergeSequence from './merge-sequence.ts'

/**
 * Covers an existing record with the contributions of the import's records
 * applied, in order, an edit among them.
 */

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`, not an edit. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => ({ existing, incomingResource, fieldsTaken, isEdit: false })

describe('MergeSequence.existingWithContributionsApplied', () => {
  it('should be the existing record itself when no contribution is an edit, takes a field or adds an identifier', () => {
    // Arrange — two links, one from a copy saying more than the server record does
    const contributionsToTyra = [
      contributionTo(storedTyra, detached(tyraWire('tyra')), HashSet.empty()),
      contributionTo(storedTyra, detached(tyraWire('tyra', { gender: 'female' })), HashSet.empty()),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(applied).toBe(storedTyra)
  })

  it('should lay each contribution’s taken fields over the existing record, later ones winning, and join their identifiers', () => {
    // Arrange
    const first = detached(
      tyraWire('tyra', {
        gender: 'male',
        birthDate: '1991-03-04',
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      })
    )
    const second = detached(tyraWire('tyra', { gender: 'female' }))
    const contributionsToTyra = [
      contributionTo(storedTyra, first, HashSet.make('gender')),
      contributionTo(storedTyra, second, HashSet.make('gender')),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(
      applied.resourceType === 'Patient'
        ? {
            id: applied.id,
            gender: applied.gender,
            birthDate: applied.birthDate,
            identifiers: applied.identifier.map(({ value }) => value),
          }
        : null
    ).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1990-01-02',
      identifiers: ['tyra', 'tyra-at-other'],
    })
  })
})

/** A patient's gender, birth date and identifier values, or `null` for another resource. */
const demographicsOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient'
    ? {
        id: resource.id,
        gender: resource.gender,
        birthDate: resource.birthDate,
        identifiers: resource.identifier.map(({ value }) => value),
      }
    : null

describe('MergeSequence.existingWithContributionsApplied, an edit among the contributions', () => {
  it('should replace the existing record’s content with the last edit, lay later taken fields over it, and keep every identifier', () => {
    // Arrange
    const storedWithOther = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: OTHER_SOURCE, value: 'existing-only' },
      ],
    })
    const edit = detached(tyraWire('tyra', { gender: 'other', birthDate: '1991-01-01' }))
    const later = detached(tyraWire('tyra', { gender: 'female' }))
    const contributionsToTyra = [
      { ...contributionTo(storedWithOther, edit, HashSet.make('birthDate')), isEdit: true },
      contributionTo(storedWithOther, later, HashSet.make('gender')),
    ] as const

    // Act
    const applied = MergeSequence.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(demographicsOf(applied)).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1991-01-01',
      identifiers: ['tyra', 'existing-only'],
    })
  })
})
