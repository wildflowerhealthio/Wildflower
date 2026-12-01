import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ReferenceTable from '../7-resolve/reference-table.ts'
import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as Contribution from './contribution.ts'

/**
 * Covers an existing record with the contributions of the import's records
 * applied, in order, an edit among them, and what is written for it.
 */

const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`, not an edit. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => ({ existing, incomingResource, fieldsTaken, isEdit: false })

describe('Contribution.existingWithContributionsApplied', () => {
  it('should be the existing record itself when no contribution is an edit, takes a field or adds an identifier', () => {
    // Arrange — two links, one from a copy saying more than the server record does
    const contributionsToTyra = [
      contributionTo(storedTyra, detached(tyraWire('tyra')), HashSet.empty()),
      contributionTo(storedTyra, detached(tyraWire('tyra', { gender: 'female' })), HashSet.empty()),
    ] as const

    // Act
    const applied = Contribution.existingWithContributionsApplied(contributionsToTyra)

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
    const applied = Contribution.existingWithContributionsApplied(contributionsToTyra)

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

describe('Contribution.existingWithContributionsApplied, an edit among the contributions', () => {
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
    const applied = Contribution.existingWithContributionsApplied(contributionsToTyra)

    // Assert
    expect(demographicsOf(applied)).toEqual({
      id: 'p-1',
      gender: 'female',
      birthDate: '1991-01-01',
      identifiers: ['tyra', 'existing-only'],
    })
  })
})

/** A reference table landing nothing, so no reference gains a link. */
const NO_LINKS = ReferenceTable.make({
  logicalReferences: [],
  provisionalLiterals: [],
  sourceUrls: [],
})

describe('Contribution.writtenOf', () => {
  it.each([
    {
      name: 'a contribution takes nothing and adds no identifier',
      contribution: contributionTo(storedTyra, detached(tyraWire('tyra')), HashSet.empty()),
      written: false,
    },
    {
      name: 'a contribution only adds an identifier',
      contribution: contributionTo(
        storedTyra,
        detached(tyraWire('tyra-at-other', {}, OTHER_SOURCE)),
        HashSet.empty()
      ),
      written: true,
    },
    {
      name: 'a contribution takes a field',
      contribution: contributionTo(
        storedTyra,
        detached(tyraWire('tyra', { gender: 'female' })),
        HashSet.make('gender')
      ),
      written: true,
    },
    {
      name: 'the reviewer edits it',
      contribution: {
        ...contributionTo(storedTyra, detached(tyraWire('tyra')), HashSet.empty()),
        isEdit: true,
      },
      written: true,
    },
  ])(
    'should write the existing record only when a contribution writes something: $name',
    ({ contribution, written }) => {
      // Act
      const writtenForm = Contribution.writtenOf(NO_LINKS, [contribution])

      // Assert
      expect(Option.map(writtenForm, literalReferenceOf)).toEqual(
        written ? Option.some('Patient/p-1') : Option.none()
      )
    }
  )
})

describe('Contribution.writtenOf, an unlinked reference of the existing record', () => {
  /** Tyra as the server holds her, her general practitioner named by identifier alone. */
  const storedWithUnlinked = stored({
    ...tyraWire('tyra'),
    id: 'p-1',
    generalPractitioner: [
      { type: 'Practitioner', identifier: { system: SOURCE, value: 'dr-brown' }, display: 'Dr. B' },
    ],
  })
  const drBrownReference = LogicalReference.make(
    'Practitioner',
    Option.getOrThrow(
      DetachedResource.keyIdentifierOf(
        detached({
          resourceType: 'Practitioner',
          identifier: [{ system: SOURCE, value: 'dr-brown' }],
        })
      )
    )
  )
  /** A contribution that takes nothing and adds no identifier, so only a link can cause a write. */
  const takingNothing = [
    contributionTo(storedWithUnlinked, detached(tyraWire('tyra')), HashSet.empty()),
  ] as const
  const tableLanding = (target: ReferenceTable.Target): ReferenceTable.Type =>
    ReferenceTable.make({
      logicalReferences: [{ logicalReference: drBrownReference, target }],
      provisionalLiterals: [],
      sourceUrls: [],
    })

  it('should write the existing record with the reference linked, its type, identifier and display kept, when the table lands it on a literal', () => {
    // Arrange
    const table = tableLanding(ReferenceTable.Literal({ literalReference: 'Practitioner/pr-1' }))

    // Act
    const written = Contribution.writtenOf(table, takingNothing)

    // Assert
    expect(
      Option.map(written, (resource) =>
        ResourceReferences.collect(resource).map(({ reference }) => ({
          reference: reference.reference,
          type: reference.type,
          identifier: reference.identifier?.value,
          display: reference.display,
        }))
      )
    ).toEqual(
      Option.some([
        {
          reference: 'Practitioner/pr-1',
          type: 'Practitioner',
          identifier: 'dr-brown',
          display: 'Dr. B',
        },
      ])
    )
  })

  it('should write nothing when the table lands the reference on a stub', () => {
    // Arrange
    const table = tableLanding(
      ReferenceTable.Stub({
        resourceType: 'Practitioner',
        keyIdentifier: Option.some(drBrownReference.identifier[0]),
        display: Option.some('Dr. Brown'),
      })
    )

    // Act
    const written = Contribution.writtenOf(table, takingNothing)

    // Assert
    expect(written).toEqual(Option.none())
  })
})
