import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type ImportPlan, OnePerRecord, RecordChoice, Contribution } from '../../domain/index.ts'
import {
  fileSetRecordOf,
  detached,
  OTHER_SOURCE,
  SOURCE,
  stored,
  storedTyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planWith } from '../../testing/resolve-plan.test-helpers.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import type * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * Covers what is written for one existing record an import contributes to,
 * and its links landed.
 */

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => Contribution.TakenFields({ existing, incomingResource, fieldsTaken })

/** The table `plan` lands. */
const tableOf = (plan: ImportPlan.Type): ReferenceTable.Type =>
  landReferences(
    ResolutionMemo.of(DateTime.unsafeMake('2026-01-01T00:00:00Z'), plan),
    plan,
    OnePerRecord.fromValues(plan.entries)
  )

/** A reference table of a plan with no records, so no reference gains a link. */
const NO_LINKS = tableOf(planWith([]))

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
      contribution: Contribution.Rewrite({
        existing: storedTyra,
        edit: detached(tyraWire('tyra')),
      }),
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
  /** Dr. Brown, keyed by the identifier the server record names him by. */
  const drBrown = fileSetRecordOf(
    detached({
      resourceType: 'Practitioner',
      identifier: [{ system: SOURCE, value: 'dr-brown' }],
    }),
    'dr-brown'
  )
  /** A contribution that takes nothing and adds no identifier, so only a link can cause a write. */
  const takingNothing = [
    contributionTo(storedWithUnlinked, detached(tyraWire('tyra')), HashSet.empty()),
  ] as const
  /** The table of a plan with Dr. Brown given `choice`. */
  const tableChoosing = (choice: RecordChoice.Type): ReferenceTable.Type =>
    tableOf(planWith([drBrown], [[drBrown, choice]]))

  it('should write the existing record with the reference linked, its type, identifier and display kept, when the table lands it on a literal', () => {
    // Arrange
    const table = tableChoosing(
      RecordChoice.MergeIntoExistingRecord({
        existing: { ...drBrown.resource, id: 'pr-1' },
        fieldsTaken: HashSet.empty(),
      })
    )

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

  it('should link no reference a contribution brings, though another record of the import has its identifier', () => {
    // Arrange — the general practitioner is what the incoming Tyra states, landed on nobody
    const naming = storedWithUnlinked.resourceType === 'Patient' ? storedWithUnlinked : null
    const storedNamingNobody = stored({ ...tyraWire('tyra'), id: 'p-1' })
    const incoming = {
      ...detached(tyraWire('tyra')),
      generalPractitioner: naming?.generalPractitioner ?? [],
    }
    const table = tableChoosing(RecordChoice.SaveAsNewRecord())

    // Act
    const written = ExistingWrites.writeOfOneExisting(table, [
      contributionTo(storedNamingNobody, incoming, HashSet.make('generalPractitioner')),
    ])

    // Assert
    expect(
      Option.map(written, ({ references }) =>
        references.map(({ reference }) => reference.reference)
      )
    ).toEqual(Option.some([null]))
  })

  it('should write nothing when the table lands the reference on a stub', () => {
    // Arrange
    const table = tableChoosing(RecordChoice.DontAdd())

    // Act
    const written = Option.map(
      ExistingWrites.writeOfOneExisting(table, takingNothing),
      (write) => write.written
    )

    // Assert
    expect(written).toEqual(Option.none())
  })
})
