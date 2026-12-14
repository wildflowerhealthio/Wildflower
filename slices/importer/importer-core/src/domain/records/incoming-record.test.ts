import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { groupPlacedResources } from '../../planning/index.ts'
import {
  copyOf,
  detached,
  drBrown,
  OTHER_SOURCE,
  prescription,
  SOURCE,
  tyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import * as IncomingRecord from './incoming-record.ts'
import * as IncomingResource from './incoming-resource.ts'
import type * as PlacedResource from './placed-resource.ts'
import * as RecordDesignation from './record-designation.ts'
import * as RecordFileSets from './record-file-sets.ts'

/**
 * Covers an incoming record: the records placed resources make in plan
 * order, which placed resource a record is taken from, and what it holds of
 * them all.
 */

/** The single record `placedResources` make. */
const recordOf = (placedResources: readonly PlacedResource.Type[]): IncomingRecord.Type => {
  const [record] = groupPlacedResources(placedResources).records
  if (record === undefined) throw new Error('The placed resources make no record')
  return record
}

/** Tyra's Patient as one file holds her, its provisional id derived as `id`. */
const tyraCopy = (
  fileName: string,
  fields: object,
  id: string,
  overrides: Partial<PlacedResource.Parts> = {}
): PlacedResource.Type =>
  copyOf(detached(tyraWire('tyra', fields)), 'tyra', fileName, {
    provisionalId: { _tag: 'Derived', id },
    ...overrides,
  })

describe('groupPlacedResources, the records', () => {
  it('should give each record where its first placed resource is, holding the key of each in plan order', () => {
    // Arrange
    const tyraA = tyraCopy('a.har', {}, 'p')
    const tyraB = tyraCopy('b.pdf', {}, 'p')

    // Act
    const records = groupPlacedResources([tyraA, prescription, tyraB, drBrown]).records

    // Assert
    expect(records.map(({ importerAssignedKeys }) => importerAssignedKeys)).toEqual([
      ['a.har/tyra', 'b.pdf/tyra'],
      ['a.har/rx-1'],
      ['a.har/rx-1#placeholder'],
    ])
  })
})

describe('groupPlacedResources, what a record holds', () => {
  it('should take the record from the last decoded placed resource, and hold every file set, literal and key of them all', () => {
    // Arrange
    const fromA = tyraCopy(
      'a.har',
      {
        identifier: [
          { system: SOURCE, value: 'tyra' },
          { system: OTHER_SOURCE, value: 'tyra-at-other' },
        ],
      },
      'p'
    )
    const fromB = tyraCopy('b.pdf', {}, 'p-b', { designation: 'Tyra from b.pdf' })
    const placeholder = tyraCopy('b.pdf', {}, 'p', { isPlaceholder: true })

    // Act
    const record = recordOf([fromA, fromB, placeholder])

    // Assert
    expect({
      designation: record.designation,
      provisionalId: record.provisionalId,
      isPlaceholder: RecordFileSets.isPlaceholder(record),
      takenFrom: RecordFileSets.takenFrom(record),
      heldBy: RecordFileSets.heldBy(record),
      namedBy: RecordFileSets.namedBy(record),
      provisionalLiterals: record.provisionalLiterals,
      importerAssignedKeys: record.importerAssignedKeys,
      resourceOfIsHeld: IncomingResource.resourceOf(record) === record.resource,
      identifiers:
        record.resource.resourceType === 'Patient'
          ? record.resource.identifier.map(({ value }) => value)
          : [],
    }).toEqual({
      designation: 'Tyra from b.pdf',
      provisionalId: { _tag: 'Derived', id: 'p-b' },
      isPlaceholder: false,
      takenFrom: fromB.fileSetId,
      heldBy: [fromA.fileSetId, fromB.fileSetId],
      namedBy: [],
      provisionalLiterals: ['Patient/p', 'Patient/p-b', 'Patient/p'],
      importerAssignedKeys: ['a.har/tyra', 'b.pdf/tyra', 'b.pdf/tyra'],
      resourceOfIsHeld: true,
      identifiers: ['tyra', 'tyra-at-other'],
    })
  })
})

describe('groupPlacedResources by source URL', () => {
  /** The copy of a Binary of `contentType` the file `fileName` brings, served at one URL. */
  const binaryCopy = (fileName: string, contentType: string): ReturnType<typeof copyOf> =>
    copyOf(detached({ resourceType: 'Binary', contentType }), 'binary', fileName, {
      sourceUrl: Option.some(new URL('https://fhir.example/r4/Binary/report-1')),
    })

  it('should make one Binary two file sets bring one record, taken from the last, named by both sets’ literals', () => {
    // Arrange
    const fromFirstCapture = binaryCopy('a.har', 'text/plain')
    const fromSecondCapture = binaryCopy('b.har', 'application/pdf')

    // Act
    const records = groupPlacedResources([fromFirstCapture, fromSecondCapture]).records

    // Assert
    expect(
      records.map((record) => ({
        importerAssignedKeys: record.importerAssignedKeys,
        provisionalLiterals: record.provisionalLiterals,
        resource: IncomingResource.resourceOf(record),
        provisionalLiteral: IncomingRecord.provisionalLiteralOf(record),
        literalReferenceIfDerived: IncomingRecord.literalReferenceIfDerived(record),
      }))
    ).toEqual([
      {
        importerAssignedKeys: ['a.har/binary', 'b.har/binary'],
        provisionalLiterals: ['Binary/minted/a.har/binary', 'Binary/minted/b.har/binary'],
        resource: fromSecondCapture.resource,
        provisionalLiteral: 'Binary/minted/b.har/binary',
        literalReferenceIfDerived: Option.none(),
      },
    ])
  })
})

describe('IncomingRecord.mergeOrder', () => {
  it('should put decoded records before placeholders, each in plan order, a record with a decoded placed resource counting as decoded', () => {
    // Arrange
    const tyraAs = (
      value: string,
      isPlaceholder: boolean,
      fileName = 'a.har'
    ): ReturnType<typeof copyOf> =>
      copyOf(detached(tyraWire(value)), value, fileName, { isPlaceholder })
    const records = groupPlacedResources([
      tyraAs('placeholder-1', true),
      tyraAs('decoded-1', false),
      tyraAs('both', true),
      tyraAs('both', false, 'b.pdf'),
      tyraAs('placeholder-2', true),
      tyraAs('decoded-2', false),
    ]).records

    // Act
    const inMergeOrder = Arr.sort(records, IncomingRecord.mergeOrder)

    // Assert
    expect(inMergeOrder.map(({ importerAssignedKeys: [first] }) => first)).toEqual([
      'a.har/decoded-1',
      'a.har/both',
      'a.har/decoded-2',
      'a.har/placeholder-1',
      'a.har/placeholder-2',
    ])
  })
})

describe('IncomingResource.resourceOf', () => {
  it('should be the resource of the last decoded placed resource, a placeholder after it not counting', () => {
    // Arrange
    const record = recordOf([
      tyraCopy('a.har', { gender: 'male' }, 'p'),
      tyraCopy('b.pdf', { gender: 'female' }, 'p'),
      tyraCopy('c.pdf', { gender: 'other' }, 'p', { isPlaceholder: true }),
    ])

    // Act
    const resource = IncomingResource.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should be the last placed resource’s when every one is a placeholder', () => {
    // Arrange
    const record = recordOf([
      tyraCopy('a.har', { gender: 'male' }, 'p', { isPlaceholder: true }),
      tyraCopy('b.pdf', { gender: 'female' }, 'p', { isPlaceholder: true }),
    ])

    // Act
    const resource = IncomingResource.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should carry every qualified identifier of every decoded placed resource, those of the one that prevails first', () => {
    // Arrange
    const record = recordOf([
      tyraCopy(
        'a.har',
        {
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: OTHER_SOURCE, value: 'tyra-at-other' },
          ],
        },
        'p'
      ),
      tyraCopy('b.pdf', {}, 'p'),
      tyraCopy(
        'c.pdf',
        {
          identifier: [
            { system: SOURCE, value: 'tyra' },
            { system: 'https://placeholder.example/id', value: 'from-a-reference' },
          ],
        },
        'p',
        { isPlaceholder: true }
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
    const derived = recordOf([tyraCopy('a.har', {}, 'p-derived')])
    const minted = recordOf([
      copyOf(detached({ resourceType: 'Binary', contentType: 'text/plain' }), 'binary'),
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

describe('IncomingRecord, what the placed resource that prevails says of it', () => {
  it('should read its provisional id, designation, source URL and whether it is a placeholder off the placed resource it is taken from, and name it under any id', () => {
    // Arrange
    const sourceUrl = new URL('https://source.example/fhir/Patient/tyra')
    const placeholder = copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', 'a.har', {
      isPlaceholder: true,
      designation: 'Tyra (placeholder)',
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const decoded = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf', {
      designation: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const record = recordOf([decoded, placeholder])
    const onlyPlaceholders = recordOf([placeholder])

    // Act / Assert
    expect({
      provisionalId: IncomingRecord.provisionalIdOf(record),
      designation: RecordDesignation.designationOf(record),
      sourceUrl: IncomingRecord.sourceUrlOf(record),
      isPlaceholder: [
        RecordFileSets.isPlaceholder(record),
        RecordFileSets.isPlaceholder(onlyPlaceholders),
      ],
      under: IncomingResource.literalReferenceUnder(record, 'p-1'),
    }).toEqual({
      provisionalId: { _tag: 'Derived', id: 'p' },
      designation: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      isPlaceholder: [false, true],
      under: 'Patient/p-1',
    })
  })
})

describe('IncomingRecord, the file sets it is in', () => {
  it('should take a record from the file set of the last decoded placed resource, else of the last when every one is a placeholder', () => {
    // Arrange
    const placeholderIn = (fileName: string): ReturnType<typeof copyOf> =>
      copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', fileName, { isPlaceholder: true })
    const fromA = copyOf(detached(tyraWire('tyra')), 'tyra', 'a.har')
    const fromB = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')

    // Act
    const fileSetIds = {
      decoded: RecordFileSets.takenFrom(recordOf([fromA, fromB, placeholderIn('c.har')])),
      placeholder: RecordFileSets.takenFrom(
        recordOf([placeholderIn('c.har'), placeholderIn('d.har')])
      ),
    }

    // Assert
    expect(fileSetIds).toEqual({
      decoded: fromB.fileSetId,
      placeholder: placeholderIn('d.har').fileSetId,
    })
  })

  it('should say which file sets hold a record and which only name it, each once, in plan order', () => {
    // Arrange
    const placeholderIn = (fileName: string): ReturnType<typeof copyOf> =>
      copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', fileName, { isPlaceholder: true })
    const fromB = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')
    const held = recordOf([placeholderIn('a.har'), fromB, fromB, placeholderIn('c.har')])
    const onlyNamed = recordOf([placeholderIn('a.har'), placeholderIn('c.har')])

    // Act
    const fileSets = [held, onlyNamed].map((record) => ({
      heldBy: RecordFileSets.heldBy(record),
      namedBy: RecordFileSets.namedBy(record),
      heldOrNamedBy: RecordFileSets.heldOrNamedBy(record),
      isPlaceholder: RecordFileSets.isPlaceholder(record),
    }))

    // Assert
    const [a, c] = [placeholderIn('a.har').fileSetId, placeholderIn('c.har').fileSetId]
    expect(fileSets).toEqual([
      {
        heldBy: [fromB.fileSetId],
        namedBy: [a, c],
        heldOrNamedBy: [a, fromB.fileSetId, c],
        isPlaceholder: false,
      },
      { heldBy: [], namedBy: [a, c], heldOrNamedBy: [a, c], isPlaceholder: true },
    ])
  })
})
