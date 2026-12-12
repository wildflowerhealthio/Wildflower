import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, HashMap, HashSet, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  ExternalReferenceCandidates,
  RecordWithCandidates,
  type ImportPlan,
  RecordChoice,
  PlacedResource,
  type RecordKey,
} from '../../domain/index.ts'
import { RecordsWithCandidates } from '../../planning/index.ts'
import {
  candidate,
  serverHolding,
  copyOf,
  detached,
  drBrown,
  OTHER_SOURCE,
  prescription,
  SOURCE,
  stored,
  storedBrown,
  storedTyra,
  tyraA as tyra,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planWith } from '../../testing/resolve-plan.test-helpers.ts'
import { landReferences } from './land-references.ts'
import * as RecordKeyIndex from './record-key-index.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * Covers where a reference lands for each choice of the record it names, by
 * everything a copy names a record by, and what a stub shows.
 */

/** The instant a stub's name for a person is judged at. */
const NOW = DateTime.unsafeMake('2026-01-01T00:00:00Z')

type Ids = readonly (readonly [PlacedResource.Type, string])[]

/** The ids `ids` gives each copy's record, by key. */
const idsOf = (ids: Ids): HashMap.HashMap<RecordKey.Type, string> =>
  HashMap.fromIterable(ids.map(([copy, id]) => [PlacedResource.recordKeyOf(copy), id] as const))

/** `resource` resolved by the reference table `plan` lands, its records under `ids`. */
const resolvedBy = <TResource extends DetachedResource.Type>(
  plan: ImportPlan.Type,
  ids: Ids,
  resource: TResource
): TResource =>
  ReferenceTable.resolve(
    landReferences(NOW, RecordKeyIndex.fromPlan(plan), plan, idsOf(ids)),
    resource
  )

/** The reference `resource` holds at `path` once resolved by the table `plan` lands. */
const landedAt = (
  plan: ImportPlan.Type,
  ids: Ids,
  resource: DetachedResource.Type,
  path: string
): unknown =>
  ResourceReferences.collect(resolvedBy(plan, ids, resource)).find((at) => at.path === path)
    ?.reference

const useStoredTyra = RecordChoice.MergeIntoExistingRecord({
  existing: storedTyra,
  fieldsTaken: HashSet.empty(),
})

describe('landReferences, a logical reference to a record of the import', () => {
  it('should land on a literal to the record saved as new, under its id', () => {
    // Arrange
    const plan = planWith([prescription, tyra])

    // Act
    const subject = landedAt(plan, [[tyra, 'new-tyra']], prescription.resource, 'subject')

    // Assert
    expect(subject).toMatchObject({ reference: 'Patient/new-tyra', type: 'Patient' })
  })

  it('should land on a literal to the server record the record merges into', () => {
    // Arrange
    const plan = planWith([prescription, tyra], [[tyra, useStoredTyra]])

    // Act
    const subject = landedAt(plan, [[tyra, 'p-1']], prescription.resource, 'subject')

    // Assert
    expect(subject).toMatchObject({ reference: 'Patient/p-1' })
  })

  it('should leave a name-only stub, shown by the person’s name, for a Patient that is not added', () => {
    // Arrange
    const plan = planWith([prescription, tyra], [[tyra, RecordChoice.DontAdd()]])

    // Act
    const subject = landedAt(plan, [], prescription.resource, 'subject')

    // Assert
    expect(subject).toMatchObject({
      reference: null,
      type: 'Patient',
      identifier: { value: 'tyra' },
      display: 'Tyra Ashford',
    })
  })

  it('should write no display on the stub of a record that is not a person, never the literal it is not written under', () => {
    // Arrange
    const fill = copyOf(
      detached({
        resourceType: 'MedicationDispense',
        identifier: [{ system: SOURCE, value: 'fill-1' }],
        status: 'completed',
        medicationCodeableConcept: { text: 'Metformin' },
        authorizingPrescription: [
          { type: 'MedicationRequest', identifier: { system: SOURCE, value: 'rx-1' } },
        ],
      }),
      'fill-1'
    )
    const plan = planWith([fill, prescription], [[prescription, RecordChoice.DontAdd()]])

    // Act
    const authorizing = landedAt(plan, [], fill.resource, 'authorizingPrescription[0]')

    // Assert
    expect(authorizing).toMatchObject({
      reference: null,
      type: 'MedicationRequest',
      identifier: { value: 'rx-1' },
      display: null,
    })
  })

  it('should show the title of a record with no key identifier on its stub, which has no identifier to name it by', () => {
    // Arrange
    const report = copyOf(
      detached({
        resourceType: 'DocumentReference',
        status: 'current',
        content: [{ attachment: { contentType: 'application/pdf' } }],
      }),
      'report',
      'a.har',
      { title: 'lab-report.pdf' }
    )
    const observation = detached({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'A1c' },
      derivedFrom: [{ reference: PlacedResource.provisionalLiteralOf(report) }],
    })
    const plan = planWith([report], [[report, RecordChoice.DontAdd()]])

    // Act
    const derivedFrom = landedAt(plan, [], observation, 'derivedFrom[0]')

    // Assert
    expect(derivedFrom).toMatchObject({
      reference: null,
      type: 'DocumentReference',
      identifier: null,
      display: 'lab-report.pdf',
    })
  })

  it('should keep the reference’s own display on the stub of a record that is not added', () => {
    // Arrange
    const plan = planWith([prescription, drBrown], [[drBrown, RecordChoice.DontAdd()]])

    // Act
    const requester = landedAt(plan, [], prescription.resource, 'requester')

    // Assert
    expect(requester).toMatchObject({ reference: null, display: 'Dr. Brown' })
  })

  it('should leave a reference to a record with no choice logical', () => {
    // Arrange
    const plan = planWith(
      [prescription, drBrown],
      [],
      serverHolding([
        [
          PlacedResource.recordKeyOf(drBrown),
          [
            candidate(storedBrown, 'probable', 'name'),
            candidate({ ...storedBrown, id: 'pr-2' }, 'probable', 'name'),
          ],
        ],
      ])
    )

    // Act
    const requester = landedAt(plan, [], prescription.resource, 'requester')

    // Assert
    expect(requester).toMatchObject({ reference: null, display: 'Dr. Brown' })
  })

  /** A Patient keyed by `value` in {@link OTHER_SOURCE}, carrying Tyra's identifier in {@link SOURCE} too. */
  const carryingTyra = (value: string): ReturnType<typeof copyOf> =>
    copyOf(
      detached(
        tyraWire(
          value,
          {
            identifier: [
              { system: OTHER_SOURCE, value },
              { system: SOURCE, value: 'tyra' },
            ],
          },
          OTHER_SOURCE
        )
      ),
      value
    )

  it('should leave a reference by an identifier two records of the import share, one keyed by it, as written', () => {
    // Arrange
    const twin = carryingTyra('twin')
    const plan = planWith([prescription, tyra, twin])
    const subjectAsWritten = ResourceReferences.collect(prescription.resource).find(
      ({ path }) => path === 'subject'
    )?.reference

    // Act
    const subject = landedAt(
      plan,
      [
        [tyra, 'new-tyra'],
        [twin, 'new-twin'],
      ],
      prescription.resource,
      'subject'
    )

    // Assert
    expect(subject).toEqual(subjectAsWritten)
  })

  it('should leave a reference by an identifier two records of the import share, neither keyed by it, logical', () => {
    // Arrange
    const twin = carryingTyra('twin')
    const otherTwin = carryingTyra('other-twin')
    const plan = planWith([prescription, twin, otherTwin])

    // Act
    const subject = landedAt(
      plan,
      [
        [twin, 'new-twin'],
        [otherTwin, 'new-other-twin'],
      ],
      prescription.resource,
      'subject'
    )

    // Assert
    expect(subject).toMatchObject({ reference: null })
  })
})

describe('landReferences, a logical reference naming no record of the import', () => {
  it.each([
    { name: 'one server record found by identifier', count: 1, reference: 'Patient/p-1' },
    { name: 'several', count: 2, reference: null },
    { name: 'none', count: 0, reference: null },
  ])('should land when the server holds $name', ({ count, reference }) => {
    // Arrange
    const tyraReference = LogicalReference.make(
      'Patient',
      Option.getOrThrow(DetachedResource.keyIdentifierOf(tyra.resource))
    )
    const candidates: readonly ResourceMatch.Candidate[] = [
      candidate(storedTyra, count > 1 ? 'probable' : 'certain', 'identifier'),
      candidate({ ...storedTyra, id: 'p-2' }, 'probable', 'identifier'),
    ].slice(0, count)
    const plan = planWith([prescription], [], (records) =>
      RecordsWithCandidates.make({
        records: records.map(RecordWithCandidates.nothingFound),
        externalReferences: ExternalReferenceCandidates.fromEntries([[tyraReference, candidates]]),
      })
    )

    // Act
    const subject = landedAt(plan, [], prescription.resource, 'subject')

    // Assert
    expect(subject).toMatchObject({ reference })
  })
})

describe('landReferences, a record’s provisional literal, source URL and meta.source', () => {
  const sourceFile = copyOf(
    detached({
      resourceType: 'DocumentReference',
      status: 'current',
      content: [{ attachment: { contentType: 'text/plain' } }],
    }),
    'source-file',
    'a.har',
    { provisionalId: { _tag: 'Derived', id: 'source-file-id' } }
  )

  /** A source file filed under Tyra by her provisional literal, as DICOM's hook files one. */
  const filedUnderTyra = detached({
    resourceType: 'DocumentReference',
    status: 'current',
    subject: { reference: `Patient/${tyra.provisionalId.id}` },
    content: [{ attachment: { contentType: 'text/plain' } }],
  })

  it('should land a reference by a record’s provisional literal where its entry’s choice puts it', () => {
    // Arrange
    const plan = planWith([sourceFile, tyra], [[tyra, useStoredTyra]])

    // Act
    const subject = landedAt(plan, [[tyra, 'p-1']], filedUnderTyra, 'subject')

    // Assert
    expect(subject).toMatchObject({ reference: 'Patient/p-1' })
  })

  it('should make a reference by the provisional literal of a record not added a stub by its key', () => {
    // Arrange
    const plan = planWith([sourceFile, tyra], [[tyra, RecordChoice.DontAdd()]])

    // Act
    const subject = landedAt(plan, [], filedUnderTyra, 'subject')

    // Assert
    expect(subject).toMatchObject({
      reference: null,
      type: 'Patient',
      identifier: { value: 'tyra' },
      display: 'Tyra Ashford',
    })
  })

  it('should point an attachment at the Binary saved as new, and leave it on the source’s URL when the Binary is not added', () => {
    // Arrange
    const sourceUrl = 'https://source.example/fhir/Binary/b-1'
    const binary = copyOf(
      detached({ resourceType: 'Binary', contentType: 'text/plain' }),
      'b-1',
      'a.har',
      {
        sourceUrl: Option.some(new URL(sourceUrl)),
      }
    )
    const document = detached({
      resourceType: 'DocumentReference',
      identifier: [{ system: SOURCE, value: 'doc-1' }],
      status: 'current',
      content: [{ attachment: { url: sourceUrl } }],
    })

    // Act
    const saved = resolvedBy(planWith([binary]), [[binary, 'new-binary']], document)
    const notAdded = resolvedBy(
      planWith([binary], [[binary, RecordChoice.DontAdd()]]),
      [],
      document
    )

    // Assert
    expect([saved, notAdded]).toMatchObject([
      { content: [{ attachment: { url: 'Binary/new-binary' } }] },
      { content: [{ attachment: { url: sourceUrl } }] },
    ])
  })

  it('should land a reference by the provisional literal of any copy of a record a source served at one URL', () => {
    // Arrange
    const binaryCopy = (fileName: string): PlacedResource.Type =>
      copyOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), 'b-1', fileName, {
        sourceUrl: Option.some(new URL('https://source.example/fhir/Binary/b-1')),
      })
    const [first, second] = [binaryCopy('a.har'), binaryCopy('b.har')]
    const byFirstCopy = detached({
      resourceType: 'DocumentReference',
      status: 'current',
      relatesTo: [{ code: 'appends', target: { reference: `Binary/${first.provisionalId.id}` } }],
      content: [{ attachment: { contentType: 'text/plain' } }],
    })

    // Act
    const target = landedAt(
      planWith([first, second]),
      [[second, 'new-binary']],
      byFirstCopy,
      'relatesTo[0].target'
    )

    // Assert
    expect(target).toMatchObject({ reference: 'Binary/new-binary' })
  })

  it('should land a provisional literal two records share, one file picked twice, and `meta.source` by it, on the last of them with a choice', () => {
    // Arrange
    const pickedAgain = copyOf(sourceFile.resource, 'source-file', 'b.har', {
      provisionalId: sourceFile.provisionalId,
    })
    const derived = detached({
      resourceType: 'Observation',
      meta: { source: 'DocumentReference/source-file-id' },
      status: 'final',
      code: { text: 'A1c' },
      derivedFrom: [{ reference: 'DocumentReference/source-file-id' }],
    })
    const twoLookAlikes = serverHolding([
      [
        PlacedResource.recordKeyOf(pickedAgain),
        [
          candidate(stored({ ...sourceFile.resource, id: 'f-1' }), 'probable', 'name'),
          candidate(stored({ ...sourceFile.resource, id: 'f-2' }), 'probable', 'name'),
        ],
      ],
    ])
    const saveFirst = [sourceFile, RecordChoice.SaveAsNewRecord()] as const

    // Act
    const resolved = [
      planWith([sourceFile, pickedAgain], [saveFirst, [pickedAgain, RecordChoice.DontAdd()]]),
      planWith([sourceFile, pickedAgain], [saveFirst], twoLookAlikes),
    ].map((plan) => resolvedBy(plan, [[sourceFile, 'minted-1']], derived))

    // Assert
    expect(resolved).toMatchObject([
      {
        meta: { source: 'DocumentReference/source-file-id' },
        derivedFrom: [{ reference: null, type: 'DocumentReference' }],
      },
      {
        meta: { source: 'DocumentReference/minted-1' },
        derivedFrom: [{ reference: 'DocumentReference/minted-1' }],
      },
    ])
  })

  it('should point `meta.source` at its source file where the source file is written', () => {
    // Arrange
    const stamped = detached({
      ...tyraWire('tyra'),
      meta: { source: 'DocumentReference/source-file-id' },
    })
    const plan = planWith([sourceFile])

    // Act
    const resolved = resolvedBy(plan, [[sourceFile, 'minted-1']], stamped)

    // Assert
    expect(resolved.meta?.source).toBe('DocumentReference/minted-1')
  })
})
