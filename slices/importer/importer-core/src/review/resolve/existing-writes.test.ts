import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Option, Record } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as RecordChoice from '../../domain/plan/record-choice.ts'
import * as Suggestion from '../../domain/plan/suggestion.ts'
import type * as PlacedResource from '../../domain/records/placed-resource.ts'
import type * as Contribution from '../../merging/contribution.ts'
import * as Contributions from '../../merging/contributions.ts'
import {
  copyOf,
  detached,
  entryOf,
  OTHER_SOURCE,
  SOURCE,
  stored,
  storedTyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as ExistingWrites from './existing-writes.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * Covers what is written for the existing records an import contributes
 * to: one existing record's write, its links landed, and the writes once
 * later contributions are applied after earlier ones.
 */

/** What `incomingResource` contributes to `existing`, taking `fieldsTaken`, not an edit. */
const contributionTo = (
  existing: FhirResourceWithId,
  incomingResource: FhirResource,
  fieldsTaken: HashSet.HashSet<string>
): Contribution.Type => ({ existing, incomingResource, fieldsTaken, isEdit: false })

/** The entry of `copy`'s record, `copy` alone, with `choice` suggested for it. */
const entrySuggesting = (
  copy: PlacedResource.Type,
  choice: Option.Option<RecordChoice.Type>
): PlanEntry.Type => entryOf([copy], Suggestion.make(choice, Suggestion.NoMatch()))

/** `contributions` with what `entry`'s record contributes, bringing the entry's resource as reviewed. */
const withContributionOfReviewed = (
  contributions: Contributions.Type,
  entry: PlanEntry.Type
): Contributions.Type =>
  Contributions.withContributionOf(contributions, entry, PlanEntry.reviewedResourceOf(entry))

/**
 * What the records of `entries` contribute, added in the order given, each
 * bringing its entry's resource as reviewed.
 */
const contributionsOf = (entries: readonly PlanEntry.Type[]): Contributions.Type =>
  Arr.reduce(entries, Contributions.empty, withContributionOfReviewed)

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

/** `map`'s entries as a record by stored literal, so two maps holding the same entries compare equal. */
const byStoredLiteral = <V>(map: HashMap.HashMap<string, V>): Record.ReadonlyRecord<string, V> =>
  Record.fromEntries(HashMap.toEntries(map))

const genderOf = (resource: FhirResourceWithId): unknown =>
  resource.resourceType === 'Patient' ? resource.gender : null

/** A reference table landing nothing, so no reference gains a link. */
const NO_LINKS = ReferenceTable.make({
  logicalReferences: [],
  provisionalLiterals: [],
  sourceUrls: [],
})

describe('ExistingWrites.writtenForOneExisting', () => {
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
      const writtenForm = ExistingWrites.writtenForOneExisting(NO_LINKS, [contribution])

      // Assert
      expect(Option.map(writtenForm, literalReferenceOf)).toEqual(
        written ? Option.some('Patient/p-1') : Option.none()
      )
    }
  )
})

describe('ExistingWrites.writtenForOneExisting, an unlinked reference of the existing record', () => {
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
    const written = ExistingWrites.writtenForOneExisting(table, takingNothing)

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
    const written = ExistingWrites.writtenForOneExisting(table, takingNothing)

    // Assert
    expect(written).toEqual(Option.none())
  })
})

describe('ExistingWrites.writesWithContributionsAfter', () => {
  it('should write each existing record with every contribution applied, the later ones after, reusing the earlier write of one the later contribute nothing to', () => {
    // Arrange
    const otherTyra = stored({ ...tyraWire('tyra'), id: 'p-2' })
    const intoOtherTyra = Option.some(
      RecordChoice.MergeIntoExistingRecord({
        existing: otherTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    )
    const earlierEntries = [
      entrySuggesting(tyraStating('tyra', 'male'), takingGender),
      entrySuggesting(tyraStating('tyra-other', 'other'), intoOtherTyra),
    ]
    const laterEntries = [
      entrySuggesting(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        takingGender
      ),
    ]
    const earlier = contributionsOf(earlierEntries)
    const earlierWrites = ExistingWrites.writesOf(NO_LINKS, earlier)

    // Act
    const writes = ExistingWrites.writesWithContributionsAfter(
      NO_LINKS,
      earlier,
      earlierWrites,
      contributionsOf(laterEntries)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      reusesEarlierWrite:
        HashMap.unsafeGet(writes, 'Patient/p-2') ===
        HashMap.unsafeGet(earlierWrites, 'Patient/p-2'),
      tyraGender: Option.map(ExistingWrites.writeFor(writes, storedTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        ExistingWrites.writesOf(NO_LINKS, contributionsOf([...earlierEntries, ...laterEntries]))
      ),
      reusesEarlierWrite: true,
      tyraGender: Option.some('female'),
    })
  })
})

describe('ExistingWrites.writesWithContributionsAfter, an existing record only the later contribute to', () => {
  it('should write an existing record no earlier record contributes to with the later contributions alone', () => {
    // Arrange
    const earlierEntries = [entrySuggesting(tyraStating('tyra', 'male'), takingGender)]
    const thirdTyra = stored({ ...tyraWire('tyra'), id: 'p-3' })
    const laterEntries = [
      entrySuggesting(
        tyraStating('tyra-placeholder', 'female', { isPlaceholder: true }),
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: thirdTyra,
            fieldsTaken: HashSet.make('gender'),
          })
        )
      ),
    ]
    const earlier = contributionsOf(earlierEntries)

    // Act
    const writes = ExistingWrites.writesWithContributionsAfter(
      NO_LINKS,
      earlier,
      ExistingWrites.writesOf(NO_LINKS, earlier),
      contributionsOf(laterEntries)
    )

    // Assert
    expect({
      writes: byStoredLiteral(writes),
      thirdGender: Option.map(ExistingWrites.writeFor(writes, thirdTyra), genderOf),
    }).toEqual({
      writes: byStoredLiteral(
        ExistingWrites.writesOf(NO_LINKS, contributionsOf([...earlierEntries, ...laterEntries]))
      ),
      thirdGender: Option.some('female'),
    })
  })
})
