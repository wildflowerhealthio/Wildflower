import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, HashSet, Option, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as KeptRecord from '../merging/kept-record.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import {
  copyOf,
  detached,
  OTHER_SOURCE,
  plannedOf,
  SOURCE,
  stored,
  storedTyra,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import * as Suggestion from '../plan/suggestion.ts'
import * as KeptRecordWrites from './kept-record-writes.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * Covers what is written for a kept record once a reference table lands its
 * links, and for every kept record once later merges are made after
 * earlier ones.
 */

/** A record of `copy` alone, bringing its resource as reviewed, with `choice` suggested for it. */
const mergingRecordOf = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): KeptRecords.MergingRecord =>
  KeptRecords.asReviewed(plannedOf([copy], Suggestion.make(choice, Suggestion.NoMatch())))

/** A copy of Tyra keyed by `value`, stating `gender`. */
const tyraStating = (
  value: string,
  gender: string,
  overrides: Partial<PlacedResource.Type> = {}
): PlacedResource.Type => copyOf(detached(tyraWire(value, { gender })), value, 'a.har', overrides)

const takingGender = Option.some(
  RecordChoice.MergeIntoExistingRecord({
    existing: storedTyra,
    fieldsTaken: HashSet.make('gender'),
  })
)

/** A reference table landing nothing, so no reference gains a link. */
const NO_LINKS = ReferenceTable.make({
  logicalReferences: [],
  provisionalLiterals: [],
  sourceUrls: [],
})

/** `map`'s entries as a record by stored literal, so two maps holding the same entries compare equal. */
const byStoredLiteral = <V>(map: HashMap.HashMap<string, V>): Record.ReadonlyRecord<string, V> =>
  Record.fromEntries(HashMap.toEntries(map))

const genderOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

describe('KeptRecordWrites.writtenOf', () => {
  it.each([
    { name: 'nothing merges into it', merge: Option.none(), written: false },
    {
      name: 'a merge takes nothing and adds no identifier',
      merge: Option.some({
        resourceMergedIn: detached(tyraWire('tyra')),
        fieldsTaken: HashSet.empty(),
        isEdit: false,
      }),
      written: false,
    },
    {
      name: 'a merge only adds an identifier',
      merge: Option.some({
        resourceMergedIn: detached(tyraWire('tyra-at-other', {}, OTHER_SOURCE)),
        fieldsTaken: HashSet.empty(),
        isEdit: false,
      }),
      written: true,
    },
    {
      name: 'a merge takes a field',
      merge: Option.some({
        resourceMergedIn: detached(tyraWire('tyra', { gender: 'female' })),
        fieldsTaken: HashSet.make('gender'),
        isEdit: false,
      }),
      written: true,
    },
    {
      name: 'the reviewer edits it',
      merge: Option.some({
        resourceMergedIn: detached(tyraWire('tyra')),
        fieldsTaken: HashSet.empty(),
        isEdit: true,
      }),
      written: true,
    },
  ])(
    'should write the kept record only when a merge writes something: $name',
    ({ merge, written }) => {
      // Arrange
      const keptRecord = KeptRecord.make(storedTyra, Option.toArray(merge))

      // Act
      const writtenForm = KeptRecordWrites.writtenOf(NO_LINKS, keptRecord)

      // Assert
      expect(Option.map(writtenForm, literalReferenceOf)).toEqual(
        written ? Option.some('Patient/p-1') : Option.none()
      )
    }
  )
})

describe('KeptRecordWrites.writtenOf, an unlinked reference of the kept record', () => {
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
  /** A merge that takes nothing and adds no identifier, so only a link can cause a write. */
  const mergingNothing = KeptRecord.make(storedWithUnlinked, [
    { resourceMergedIn: detached(tyraWire('tyra')), fieldsTaken: HashSet.empty(), isEdit: false },
  ])
  const tableLanding = (target: ReferenceTable.Target): ReferenceTable.Type =>
    ReferenceTable.make({
      logicalReferences: [{ logicalReference: drBrownReference, target }],
      provisionalLiterals: [],
      sourceUrls: [],
    })

  it('should write the kept record with the reference linked, its type, identifier and display kept, when the table lands it on a literal', () => {
    // Arrange
    const table = tableLanding(ReferenceTable.Literal({ literalReference: 'Practitioner/pr-1' }))

    // Act
    const written = KeptRecordWrites.writtenOf(table, mergingNothing)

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
    const written = KeptRecordWrites.writtenOf(table, mergingNothing)

    // Assert
    expect(written).toEqual(Option.none())
  })
})

describe('KeptRecordWrites.writesWithMergesAfter', () => {
  it('should write each kept record as with every merge made, the later ones after, reusing the earlier write of one the later make no merge into', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({
        existing: otherTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const earlierMergingRecords = [
      mergingRecordOf(tyraStating('tyra', 'male'), takingGender),
      mergingRecordOf(tyraStating('tyra-other', 'other'), intoOtherTyra),
    ]
    const laterMergingRecords = [
      mergingRecordOf(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        takingGender
      ),
    ]
    const earlier = KeptRecords.fromRecordChoices(earlierMergingRecords)
    const earlierWrites = KeptRecordWrites.writesOf(NO_LINKS, earlier)

    // Act
    const writes = KeptRecordWrites.writesWithMergesAfter(
      NO_LINKS,
      earlier,
      earlierWrites,
      KeptRecords.fromRecordChoices(laterMergingRecords)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      reusesEarlierWrite:
        HashMap.unsafeGet(writes, 'Patient/p-2') ===
        HashMap.unsafeGet(earlierWrites, 'Patient/p-2'),
      tyraGender: Option.map(KeptRecordWrites.writeFor(writes, storedTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        KeptRecordWrites.writesOf(
          NO_LINKS,
          KeptRecords.fromRecordChoices([...earlierMergingRecords, ...laterMergingRecords])
        )
      ),
      reusesEarlierWrite: true,
      tyraGender: Option.some('female'),
    })
  })
})

describe('KeptRecordWrites.writesWithMergesAfter, a kept record only the later merge into', () => {
  it('should write a kept record no earlier record merges into with the later merges alone', () => {
    // Arrange
    const earlierMergingRecords = [mergingRecordOf(tyraStating('tyra', 'male'), takingGender)]
    const thirdTyra = stored({ ...tyraWire('tyra'), id: 'p-3' })
    const laterMergingRecords = [
      mergingRecordOf(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: thirdTyra,
            fieldsTaken: HashSet.make('gender'),
          })
        )
      ),
    ]
    const earlier = KeptRecords.fromRecordChoices(earlierMergingRecords)

    // Act
    const writes = KeptRecordWrites.writesWithMergesAfter(
      NO_LINKS,
      earlier,
      KeptRecordWrites.writesOf(NO_LINKS, earlier),
      KeptRecords.fromRecordChoices(laterMergingRecords)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      thirdGender: Option.map(KeptRecordWrites.writeFor(writes, thirdTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        KeptRecordWrites.writesOf(
          NO_LINKS,
          KeptRecords.fromRecordChoices([...earlierMergingRecords, ...laterMergingRecords])
        )
      ),
      thirdGender: Option.some('female'),
    })
  })
})
