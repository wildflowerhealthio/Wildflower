import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, HashMap, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type ImportPlan,
  type FileSetRecord,
  RecordChoice,
  RecordKeyed,
} from '../../domain/index.ts'
import {
  fileSetRecordOf,
  detached,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import { planWith } from '../../testing/resolve-plan.test-helpers.ts'
import { landReferences } from './land-references.ts'
import * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * Covers applying a reference table to one resource: each way of naming a
 * record landed on its target, a stub's display, and what a stub leaves.
 */

/** The instant a stub's name for a person is judged at. */
const NOW = DateTime.unsafeMake('2026-01-01T00:00:00Z')

const SOURCE_URL = 'https://source.example/fhir/Binary/b-1'

/** A file-set record of `wire` under the provisional id `stage-<name>`, titled `Lab report`, with `overrides` over it. */
const stagedFileSetRecordOf = (
  name: string,
  wire: object,
  overrides: Partial<FileSetRecord.Type> = {}
): FileSetRecord.Type =>
  fileSetRecordOf(detached(wire), name, 'a.har', {
    designation: 'Lab report',
    provisionalId: { _tag: 'Minted', id: `stage-${name}` },
    ...overrides,
  })

const tyra = stagedFileSetRecordOf('tyra', tyraWire('tyra'))
const binary = stagedFileSetRecordOf(
  'binary',
  { resourceType: 'Binary', contentType: 'text/plain' },
  { sourceUrl: Option.some(new URL(SOURCE_URL)) }
)

/** A source file naming Tyra and the Binary by their provisional literals, its attachment by the source's URL, read from itself. */
const sourceFileWire = {
  resourceType: 'DocumentReference',
  status: 'current',
  meta: { source: 'DocumentReference/stage-file' },
  subject: { reference: 'Patient/stage-tyra' },
  author: [{ reference: 'Binary/stage-binary' }],
  content: [{ attachment: { contentType: 'text/plain', url: SOURCE_URL } }],
}
const sourceFile = stagedFileSetRecordOf('file', sourceFileWire)

/** The table `plan` lands, each record written under the id `ids` gives it by its file-set record. */
const tableOf = (
  plan: ImportPlan.Type,
  ids: readonly (readonly [FileSetRecord.Type, string])[] = []
): ReferenceTable.Type =>
  landReferences(
    ResolutionMemo.of(NOW, plan),
    plan,
    HashMap.fromIterable(
      ids.map(([fileSetRecord, id]) => [RecordKeyed.keyOf(fileSetRecord), id] as const)
    )
  )

/** `fileSetRecords`, none of them added. */
const notAdding = (fileSetRecords: readonly FileSetRecord.Type[]): ImportPlan.Type =>
  planWith(
    fileSetRecords,
    fileSetRecords.map((fileSetRecord) => [fileSetRecord, RecordChoice.DontAdd()] as const)
  )

describe('ReferenceTable.resolve', () => {
  it('should land each way of naming a record with a literal target on its literal', () => {
    // Arrange
    const fileSetRecords = [tyra, binary, sourceFile]
    const table = tableOf(
      planWith(
        fileSetRecords,
        fileSetRecords.map(
          (fileSetRecord) => [fileSetRecord, RecordChoice.SaveAsNewRecord()] as const
        )
      ),
      [
        [tyra, 'p-1'],
        [binary, 'b-new'],
        [sourceFile, 'f-1'],
      ]
    )

    // Act
    const resolved = ReferenceTable.resolve(table, sourceFile.resource)

    // Assert
    expect(resolved).toMatchObject({
      meta: { source: 'DocumentReference/f-1' },
      subject: { reference: 'Patient/p-1' },
      author: [{ reference: 'Binary/b-new' }],
      content: [{ attachment: { url: 'Binary/b-new' } }],
    })
  })

  it('should leave a source URL that two records were read from, landing on two literals, as it is, as a literal or an attachment URL', () => {
    // Arrange
    const servedAt = { sourceUrl: Option.some(new URL(SOURCE_URL)) }
    const tyraServed = stagedFileSetRecordOf('tyra-a', tyraWire('tyra-a'), servedAt)
    const tyraServedAgain = stagedFileSetRecordOf('tyra-b', tyraWire('tyra-b'), servedAt)
    const fileSetRecords = [tyraServed, tyraServedAgain]
    const table = tableOf(
      planWith(
        fileSetRecords,
        fileSetRecords.map(
          (fileSetRecord) => [fileSetRecord, RecordChoice.SaveAsNewRecord()] as const
        )
      ),
      [
        [tyraServed, 'p-1'],
        [tyraServedAgain, 'p-2'],
      ]
    )
    const naming = detached({
      resourceType: 'DocumentReference',
      status: 'current',
      author: [{ reference: SOURCE_URL }],
      content: [{ attachment: { contentType: 'text/plain', url: SOURCE_URL } }],
    })

    // Act
    const resolved = ReferenceTable.resolve(table, naming)

    // Assert
    expect(resolved).toMatchObject({
      author: [{ reference: SOURCE_URL }],
      content: [{ attachment: { url: SOURCE_URL } }],
    })
  })

  it('should make a provisional literal a stub by the record’s type and key, by its type and display alone with no key identifier, and leave a source URL and meta.source with a stub target as they are', () => {
    // Arrange
    const table = tableOf(notAdding([tyra, binary, sourceFile]))

    // Act
    const resolved = ReferenceTable.resolve(table, sourceFile.resource)

    // Assert
    expect(resolved).toMatchObject({
      meta: { source: 'DocumentReference/stage-file' },
      subject: {
        reference: null,
        type: 'Patient',
        identifier: { value: 'tyra' },
        display: 'Tyra Ashford',
      },
      author: [{ reference: null, type: 'Binary', identifier: null, display: 'Lab report' }],
      content: [{ attachment: { url: SOURCE_URL } }],
    })
  })

  it('should give a logical reference to a stub the stub’s display only when it has none of its own', () => {
    // Arrange
    const table = tableOf(notAdding([tyra]))
    const named = (display: string | null): DetachedResource.Type =>
      detached({
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'A1c' },
        subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' }, display },
      })

    // Act
    const displays = [named(null), named('T. Ashford')].map((resource) =>
      ResourceReferences.collect(ReferenceTable.resolve(table, resource)).map(
        ({ reference }) => reference.display
      )
    )

    // Assert
    expect(displays).toEqual([['Tyra Ashford'], ['T. Ashford']])
  })

  it('should write no display on a stub that has none, by a logical reference or a provisional literal', () => {
    // Arrange
    const table = tableOf(
      notAdding([stagedFileSetRecordOf('tyra', tyraWire('tyra', { name: [] }))])
    )
    const naming = (subject: object): DetachedResource.Type =>
      detached({ resourceType: 'Observation', status: 'final', code: { text: 'A1c' }, subject })

    // Act
    const subjects = [
      naming({ type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } }),
      naming({ reference: 'Patient/stage-tyra' }),
    ].map((resource) =>
      ResourceReferences.collect(ReferenceTable.resolve(table, resource)).map(({ reference }) => ({
        reference: reference.reference,
        display: reference.display,
      }))
    )

    // Assert
    expect(subjects).toEqual([
      [{ reference: null, display: null }],
      [{ reference: null, display: null }],
    ])
  })
})

describe('ReferenceTable.equivalence', () => {
  it('should hold two targets one when they say the same thing: a literal by its text, a stub by every part', () => {
    // Arrange
    const keyIdentifier = DetachedResource.keyIdentifierOf(tyra.resource)
    const tyraStub = (display: string): ReferenceTable.Target =>
      ReferenceTable.Stub({ resourceType: 'Patient', keyIdentifier, display: Option.some(display) })
    const pairs: readonly (readonly [ReferenceTable.Target, ReferenceTable.Target])[] = [
      [
        ReferenceTable.Literal({ literalReference: 'Patient/p-1' }),
        ReferenceTable.Literal({ literalReference: 'Patient/p-1' }),
      ],
      [
        ReferenceTable.Literal({ literalReference: 'Patient/p-1' }),
        ReferenceTable.Literal({ literalReference: 'Practitioner/p-1' }),
      ],
      [tyraStub('Tyra Ashford'), tyraStub('Tyra Ashford')],
      [tyraStub('Tyra Ashford'), tyraStub('T. Ashford')],
      [
        tyraStub('Tyra Ashford'),
        ReferenceTable.Stub({
          resourceType: 'Practitioner',
          keyIdentifier,
          display: Option.some('Tyra Ashford'),
        }),
      ],
      [ReferenceTable.Literal({ literalReference: 'Patient/p-1' }), tyraStub('Tyra Ashford')],
    ]

    // Act
    const areOne = pairs.map(([left, right]) => ReferenceTable.equivalence(left, right))

    // Assert
    expect(areOne).toEqual([true, false, true, false, false, false])
  })
})
