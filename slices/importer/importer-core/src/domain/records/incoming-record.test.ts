import { Array as Arr, Option } from 'effect'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import { groupFileSetRecords } from '../../planning/plan-batch/group-file-set-records.ts'
import {
  fileSetRecordOf,
  detached,
  drBrown,
  OTHER_SOURCE,
  prescription,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as FileSetMember from './file-set-member.ts'
import type * as FileSetRecord from './file-set-record.ts'
import * as IncomingRecord from './incoming-record.ts'
import * as IncomingResource from './incoming-resource.ts'
import * as RecordDesignation from './record-designation.ts'

/**
 * Covers an incoming record: the records file-set records make in plan
 * order, which file-set record a record is taken from, and what it holds of
 * them all.
 */

/** The single record `fileSetRecords` make. */
const recordOf = (fileSetRecords: readonly FileSetRecord.Type[]): IncomingRecord.Type => {
  const [record] = groupFileSetRecords(fileSetRecords).records
  if (record === undefined) throw new Error('The file-set records make no record')
  return record
}

/** Tyra's Patient as one file holds her, its provisional id derived as `id`. */
const tyraFileSetRecord = (
  fileName: string,
  fields: object,
  id: string,
  overrides: Partial<FileSetRecord.Parts> = {}
): FileSetRecord.Type =>
  fileSetRecordOf(detached(tyraWire('tyra', fields)), 'tyra', fileName, {
    provisionalId: { _tag: 'Derived', id },
    ...overrides,
  })

describe('groupFileSetRecords, the records', () => {
  it('should give each record where its first file-set record is, holding the key of each in plan order', () => {
    // Arrange
    const tyraA = tyraFileSetRecord('a.har', {}, 'p')
    const tyraB = tyraFileSetRecord('b.pdf', {}, 'p')

    // Act
    const records = groupFileSetRecords([tyraA, prescription, tyraB, drBrown]).records

    // Assert
    expect(records.map(({ batchScopedKeys }) => batchScopedKeys)).toEqual([
      ['a.har/tyra', 'b.pdf/tyra'],
      ['a.har/rx-1'],
      ['a.har/rx-1#placeholder'],
    ])
  })
})

describe('groupFileSetRecords, what a record holds', () => {
  it('should take the record from the last decoded file-set record, and hold every file set, literal and key of them all', () => {
    // Arrange
    const fromA = tyraFileSetRecord(
      'a.har',
      {
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      },
      'p'
    )
    const fromB = tyraFileSetRecord('b.pdf', {}, 'p-b', { designation: 'Tyra from b.pdf' })
    const implied = tyraFileSetRecord('b.pdf', {}, 'p', { isImplied: true })

    // Act
    const record = recordOf([fromA, fromB, implied])

    // Assert
    expect({
      designation: record.designation,
      provisionalId: record.provisionalId,
      isImplied: FileSetMember.isImplied(record),
      takenFrom: FileSetMember.takenFrom(record),
      heldBy: FileSetMember.heldBy(record),
      namedBy: FileSetMember.namedBy(record),
      provisionalLiterals: record.provisionalLiterals,
      batchScopedKeys: record.batchScopedKeys,
      resourceOfIsHeld: IncomingResource.resourceOf(record) === record.resource,
      identifiers:
        record.resource.resourceType === 'Patient'
          ? record.resource.identifier.map(({ value }) => value)
          : [],
    }).toEqual({
      designation: 'Tyra from b.pdf',
      provisionalId: { _tag: 'Derived', id: 'p-b' },
      isImplied: false,
      takenFrom: fromB.fileSetId,
      heldBy: [fromA.fileSetId, fromB.fileSetId],
      namedBy: [],
      provisionalLiterals: ['Patient/p', 'Patient/p-b', 'Patient/p'],
      batchScopedKeys: ['a.har/tyra', 'b.pdf/tyra', 'b.pdf/tyra'],
      resourceOfIsHeld: true,
      identifiers: ['tyra', 'tyra-at-other'],
    })
  })
})

describe('groupFileSetRecords by source URL', () => {
  /** The file-set record of a Binary of `contentType` the file `fileName` brings, served at one URL. */
  const binaryFileSetRecord = (
    fileName: string,
    contentType: string
  ): ReturnType<typeof fileSetRecordOf> =>
    fileSetRecordOf(detached({ resourceType: 'Binary', contentType }), 'binary', fileName, {
      sourceUrl: Option.some(new URL('https://fhir.example/r4/Binary/report-1')),
    })

  it('should make one Binary two file sets bring one record, taken from the last, named by both sets’ literals', () => {
    // Arrange
    const fromFirstCapture = binaryFileSetRecord('a.har', 'text/plain')
    const fromSecondCapture = binaryFileSetRecord('b.har', 'application/pdf')

    // Act
    const records = groupFileSetRecords([fromFirstCapture, fromSecondCapture]).records

    // Assert
    expect(
      records.map((record) => ({
        batchScopedKeys: record.batchScopedKeys,
        provisionalLiterals: record.provisionalLiterals,
        resource: IncomingResource.resourceOf(record),
        provisionalLiteral: IncomingRecord.provisionalLiteralOf(record),
        literalReferenceIfDerived: IncomingRecord.literalReferenceIfDerived(record),
      }))
    ).toEqual([
      {
        batchScopedKeys: ['a.har/binary', 'b.har/binary'],
        provisionalLiterals: ['Binary/minted/a.har/binary', 'Binary/minted/b.har/binary'],
        resource: fromSecondCapture.resource,
        provisionalLiteral: 'Binary/minted/b.har/binary',
        literalReferenceIfDerived: Option.none(),
      },
    ])
  })
})

describe('IncomingRecord.mergeOrder and inMergeOrder', () => {
  it('should put decoded records before implied records, each in plan order, a record with a decoded file-set record counting as decoded, sorted by the order or put in it in one pass', () => {
    // Arrange
    const tyraAs = (
      value: string,
      isImplied: boolean,
      fileName = 'a.har'
    ): ReturnType<typeof fileSetRecordOf> =>
      fileSetRecordOf(detached(tyraWire(value)), value, fileName, { isImplied })
    const records = groupFileSetRecords([
      tyraAs('implied-1', true),
      tyraAs('decoded-1', false),
      tyraAs('both', true),
      tyraAs('both', false, 'b.pdf'),
      tyraAs('implied-2', true),
      tyraAs('decoded-2', false),
    ]).records

    // Act
    const orderings = [
      Arr.sort(records, IncomingRecord.mergeOrder),
      IncomingRecord.inMergeOrder(records),
    ].map((ordered) => ordered.map(({ batchScopedKeys: [first] }) => first))

    // Assert
    const expected = [
      'a.har/decoded-1',
      'a.har/both',
      'a.har/decoded-2',
      'a.har/implied-1',
      'a.har/implied-2',
    ]
    expect(orderings).toEqual([expected, expected])
  })

  it('should put records in the order the merge-order sort gives, whatever order and mix of decoded and implied records come in', () => {
    // Arrange
    const records = groupFileSetRecords(
      ['decoded-1', 'implied-1', 'decoded-2', 'implied-2', 'decoded-3'].map((value) =>
        fileSetRecordOf(detached(tyraWire(value)), value, 'a.har', {
          isImplied: value.startsWith('implied'),
        })
      )
    ).records

    fc.assert(
      fc.property(fc.shuffledSubarray([...records]), (cameIn) => {
        // Act
        const inOnePass = IncomingRecord.inMergeOrder(cameIn)

        // Assert
        expect(inOnePass).toEqual(Arr.sort(cameIn, IncomingRecord.mergeOrder))
      })
    )
  })
})

describe('IncomingResource.resourceOf', () => {
  it('should be the resource of the last decoded file-set record, an implied record after it not counting', () => {
    // Arrange
    const record = recordOf([
      tyraFileSetRecord('a.har', { gender: 'male' }, 'p'),
      tyraFileSetRecord('b.pdf', { gender: 'female' }, 'p'),
      tyraFileSetRecord('c.pdf', { gender: 'other' }, 'p', { isImplied: true }),
    ])

    // Act
    const resource = IncomingResource.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should be the last file-set record’s when every one is implied', () => {
    // Arrange
    const record = recordOf([
      tyraFileSetRecord('a.har', { gender: 'male' }, 'p', { isImplied: true }),
      tyraFileSetRecord('b.pdf', { gender: 'female' }, 'p', { isImplied: true }),
    ])

    // Act
    const resource = IncomingResource.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should carry every qualified identifier of every decoded file-set record, those of the one that prevails first', () => {
    // Arrange
    const record = recordOf([
      tyraFileSetRecord(
        'a.har',
        {
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: OTHER_SOURCE, value: 'tyra-at-other' },
          ],
        },
        'p'
      ),
      tyraFileSetRecord('b.pdf', {}, 'p'),
      tyraFileSetRecord(
        'c.pdf',
        {
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: 'https://implied.example/id', value: 'from-a-reference' },
          ],
        },
        'p',
        { isImplied: true }
      ),
    ])

    // Act
    const resource = IncomingResource.resourceOf(record)

    // Assert
    expect(
      resource.resourceType === 'Patient' ? resource.identifier.map(({ value }) => value) : []
    ).toEqual(['tyra', 'tyra-at-other'])
  })
})

describe('IncomingRecord.provisionalLiteralOf and literalReferenceIfDerived', () => {
  it('should name the record by its provisional id, and give it as derived only when it is', () => {
    // Arrange
    const derived = recordOf([tyraFileSetRecord('a.har', {}, 'p-derived')])
    const minted = recordOf([
      fileSetRecordOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), 'binary'),
    ])

    // Act / Assert
    expect({
      derived: [
        IncomingRecord.provisionalLiteralOf(derived),
        IncomingRecord.literalReferenceIfDerived(derived),
      ],
      minted: [
        IncomingRecord.provisionalLiteralOf(minted),
        IncomingRecord.literalReferenceIfDerived(minted),
      ],
    }).toEqual({
      derived: ['Patient/p-derived', Option.some('Patient/p-derived')],
      minted: ['Binary/minted/a.har/binary', Option.none()],
    })
  })
})

describe('IncomingRecord, what the file-set record that prevails says of it', () => {
  it('should read its provisional id, designation, source URL and whether it is implied off the file-set record it is taken from, and name it under any id', () => {
    // Arrange
    const sourceUrl = new URL('https://source.example/fhir/Patient/tyra')
    const implied = fileSetRecordOf(detached(tyraWire('tyra')), 'rx-1#placeholder', 'a.har', {
      isImplied: true,
      designation: 'Tyra (implied)',
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const decoded = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf', {
      designation: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const record = recordOf([decoded, implied])
    const onlyImplied = recordOf([implied])

    // Act / Assert
    expect({
      provisionalId: IncomingRecord.provisionalIdOf(record),
      designation: RecordDesignation.designationOf(record),
      sourceUrl: IncomingRecord.sourceUrlOf(record),
      isImplied: [FileSetMember.isImplied(record), FileSetMember.isImplied(onlyImplied)],
      under: IncomingResource.literalReferenceUnder(record, 'p-1'),
    }).toEqual({
      provisionalId: { _tag: 'Derived', id: 'p' },
      designation: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      isImplied: [false, true],
      under: 'Patient/p-1',
    })
  })
})

describe('IncomingRecord, the file sets it is in', () => {
  it('should take a record from the file set of the last decoded file-set record, else of the last when every one is implied', () => {
    // Arrange
    const impliedIn = (fileName: string): ReturnType<typeof fileSetRecordOf> =>
      fileSetRecordOf(detached(tyraWire('tyra')), 'rx-1#placeholder', fileName, { isImplied: true })
    const fromA = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'a.har')
    const fromB = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')

    // Act
    const fileSetIds = {
      decoded: FileSetMember.takenFrom(recordOf([fromA, fromB, impliedIn('c.har')])),
      implied: FileSetMember.takenFrom(recordOf([impliedIn('c.har'), impliedIn('d.har')])),
    }

    // Assert
    expect(fileSetIds).toEqual({
      decoded: fromB.fileSetId,
      implied: impliedIn('d.har').fileSetId,
    })
  })

  it('should say which file sets hold a record and which only name it, each once, in plan order', () => {
    // Arrange
    const impliedIn = (fileName: string): ReturnType<typeof fileSetRecordOf> =>
      fileSetRecordOf(detached(tyraWire('tyra')), 'rx-1#placeholder', fileName, { isImplied: true })
    const fromB = fileSetRecordOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')
    const held = recordOf([impliedIn('a.har'), fromB, fromB, impliedIn('c.har')])
    const onlyNamed = recordOf([impliedIn('a.har'), impliedIn('c.har')])

    // Act
    const fileSets = [held, onlyNamed].map((record) => ({
      heldBy: FileSetMember.heldBy(record),
      namedBy: FileSetMember.namedBy(record),
      heldOrNamedBy: FileSetMember.memberOf(record),
      isImplied: FileSetMember.isImplied(record),
    }))

    // Assert
    const [a, c] = [impliedIn('a.har').fileSetId, impliedIn('c.har').fileSetId]
    expect(fileSets).toEqual([
      {
        heldBy: [fromB.fileSetId],
        namedBy: [a, c],
        heldOrNamedBy: [a, fromB.fileSetId, c],
        isImplied: false,
      },
      { heldBy: [], namedBy: [a, c], heldOrNamedBy: [a, c], isImplied: true },
    ])
  })
})
