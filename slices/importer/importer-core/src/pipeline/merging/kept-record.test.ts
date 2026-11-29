import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as KeptRecord from './kept-record.ts'

/**
 * Covers a kept record as merged once the import's records merge into it, in
 * order, and an edit among them.
 */

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

describe('KeptRecord.asMerged', () => {
  it('should be the kept record itself while nothing merges into it', () => {
    // Arrange / Act
    const asMerged = KeptRecord.asMerged(KeptRecord.make(storedTyra, []))

    // Assert
    expect(asMerged).toBe(storedTyra)
  })

  it('should be the kept record itself when no merge is an edit, takes a field or adds an identifier', () => {
    // Arrange — two links, one from a copy saying more than the server record does
    const keptRecord = KeptRecord.make(storedTyra, [
      { resourceMergedIn: detached(tyraWire('tyra')), fieldsTaken: HashSet.empty(), isEdit: false },
      {
        resourceMergedIn: detached(tyraWire('tyra', { gender: 'female' })),
        fieldsTaken: HashSet.empty(),
        isEdit: false,
      },
    ])

    // Act
    const asMerged = KeptRecord.asMerged(keptRecord)

    // Assert
    expect(asMerged).toBe(storedTyra)
  })

  it('should lay each merge’s taken fields over the kept record, later ones winning, and join their identifiers', () => {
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
    const keptRecord = KeptRecord.make(storedTyra, [
      { resourceMergedIn: first, fieldsTaken: HashSet.make('gender'), isEdit: false },
      { resourceMergedIn: second, fieldsTaken: HashSet.make('gender'), isEdit: false },
    ])

    // Act
    const asMerged = KeptRecord.asMerged(keptRecord)

    // Assert
    expect(
      asMerged.resourceType === 'Patient'
        ? {
            id: asMerged.id,
            gender: asMerged.gender,
            birthDate: asMerged.birthDate,
            identifiers: asMerged.identifier.map(({ value }) => value),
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

describe('KeptRecord.asMerged, merged again', () => {
  it('should give the same object for the same merges, and merge again when one takes other fields or is an edit', () => {
    // Arrange
    const merged = detached(tyraWire('tyra', { gender: 'female' }))
    const mergeOf = (fieldsTaken: readonly string[], isEdit: boolean): KeptRecord.Merge => ({
      resourceMergedIn: merged,
      fieldsTaken: HashSet.fromIterable(fieldsTaken),
      isEdit,
    })
    const takingGender = KeptRecord.asMerged(
      KeptRecord.make(storedTyra, [mergeOf(['gender'], false)])
    )

    // Act
    const [again, takingNothing, asAnEdit] = [
      mergeOf(['gender'], false),
      mergeOf([], false),
      mergeOf([], true),
    ].map((merge) => KeptRecord.asMerged(KeptRecord.make(storedTyra, [merge])))

    // Assert
    expect({
      again: again === takingGender,
      takingNothing: takingNothing === storedTyra,
      asAnEdit: asAnEdit !== takingGender && asAnEdit !== storedTyra,
    }).toEqual({ again: true, takingNothing: true, asAnEdit: true })
  })
})

describe('KeptRecord.asMerged, an edit among the merges', () => {
  it('should replace the kept record’s content with the last edit, lay later taken fields over it, and keep every identifier', () => {
    // Arrange
    const storedWithOther = stored({
      ...tyraWire('tyra'),
      id: 'p-1',
      identifier: [
        { system: SOURCE, value: 'tyra' },
        { system: OTHER_SOURCE, value: 'kept' },
      ],
    })
    const edit = detached(tyraWire('tyra', { gender: 'other', birthDate: '1991-01-01' }))
    const later = detached(tyraWire('tyra', { gender: 'female' }))
    const keptRecord = KeptRecord.make(storedWithOther, [
      { resourceMergedIn: edit, fieldsTaken: HashSet.make('birthDate'), isEdit: true },
      { resourceMergedIn: later, fieldsTaken: HashSet.make('gender'), isEdit: false },
    ])

    // Act
    const asMerged = KeptRecord.asMerged(keptRecord)

    // Assert
    expect(demographicsOf(asMerged)).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1991-01-01',
      identifiers: ['tyra', 'kept'],
    })
  })
})
