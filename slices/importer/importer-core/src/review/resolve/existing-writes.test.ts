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

import type { Contribution } from '../../merging/index.ts'
import {
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  storedTyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as ExistingWrites from './existing-writes.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * Covers what is written for one existing record an import contributes to,
 * and its links landed.
 */

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`, not an edit. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => ({ existing, incomingResource, fieldsTaken, isEdit: false })

/** A reference table landing nothing, so no reference gains a link. */
const NO_LINKS = ReferenceTable.make({
  logicalReferences: [],
  provisionalLiterals: [],
  sourceUrls: [],
})

describe('ExistingWrites.writeOfOneExisting', () => {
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
      const writtenForm = Option.map(
        ExistingWrites.writeOfOneExisting(NO_LINKS, [contribution]),
        (write) => write.written
      )

      // Assert
      expect(Option.map(writtenForm, literalReferenceOf)).toEqual(
        written ? Option.some('Patient/p-1') : Option.none()
      )
    }
  )
})

describe('ExistingWrites.writeOfOneExisting, an unlinked reference of the existing record', () => {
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
    const written = Option.map(
      ExistingWrites.writeOfOneExisting(table, takingNothing),
      (write) => write.written
    )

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
    const written = Option.map(
      ExistingWrites.writeOfOneExisting(table, takingNothing),
      (write) => write.written
    )

    // Assert
    expect(written).toEqual(Option.none())
  })
})
