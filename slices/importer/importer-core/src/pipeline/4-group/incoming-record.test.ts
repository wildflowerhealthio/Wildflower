import { Array as Arr, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  copyOf,
  detached,
  drBrown,
  OTHER_SOURCE,
  prescription,
  SOURCE,
  tyraWire,
} from '../plan/import-plan.test-helpers.ts'
import * as IncomingRecord from './incoming-record.ts'

/**
 * Covers an incoming record: the records copies make in plan order, which
 * copy is the record, and the identifiers its resource carries.
 */

/** The single record `copies` make. */
const recordOf = (copies: Parameters<typeof IncomingRecord.fromCopies>[0]): IncomingRecord.Type => {
  const [record] = IncomingRecord.fromCopies(copies)
  if (record === undefined) throw new Error('The copies make no record')
  return record
}

/** Tyra's Patient as one file holds her, its provisional id derived as `id`. */
const tyraCopy = (fileName: string, fields: object, id: string): ReturnType<typeof copyOf> =>
  copyOf(detached(tyraWire('tyra', fields)), 'tyra', fileName, {
    provisionalId: { _tag: 'Derived', id },
  })

describe('IncomingRecord.fromCopies', () => {
  it('should give each record where its first copy is, its copies in plan order', () => {
    // Arrange
    const tyraA = tyraCopy('a.har', {}, 'p')
    const tyraB = tyraCopy('b.pdf', {}, 'p')

    // Act
    const records = IncomingRecord.fromCopies([tyraA, prescription, tyraB, drBrown])

    // Assert
    expect(
      records.map(({ copies }) => copies.map(({ importerAssignedKey }) => importerAssignedKey))
    ).toEqual([['a.har/tyra', 'b.pdf/tyra'], ['a.har/rx-1'], ['a.har/rx-1#placeholder']])
  })
})

describe('IncomingRecord.fromCopies, what a record holds', () => {
  it('should hold its record copy, the last decoded one, and its resource, which resourceOf reads back', () => {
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
    const fromB = tyraCopy('b.pdf', {}, 'p')
    const placeholder = { ...tyraCopy('c.pdf', {}, 'p'), isPlaceholder: true }

    // Act
    const record = recordOf([fromA, fromB, placeholder])

    // Assert
    expect({
      recordCopyIsTheLastDecoded: record.recordCopy === fromB,
      resourceOfIsHeld: IncomingRecord.resourceOf(record) === record.resource,
      identifiers:
        record.resource.resourceType === 'Patient'
          ? record.resource.identifier.map(({ value }) => value)
          : [],
    }).toEqual({
      recordCopyIsTheLastDecoded: true,
      resourceOfIsHeld: true,
      identifiers: ['tyra', 'tyra-at-other'],
    })
  })
})

describe('IncomingRecord.fromCopies by source URL', () => {
  /** The copy of a Binary of `contentType` the file `fileName` brings, served at one URL. */
  const binaryCopy = (fileName: string, contentType: string): ReturnType<typeof copyOf> =>
    copyOf(detached({ resourceType: 'Binary', contentType }), 'binary', fileName, {
      sourceUrl: Option.some(new URL('https://fhir.example/r4/Binary/report-1')),
    })

  it('should make two file sets’ copies of one Binary one record with both copies, the last decoded copy the record', () => {
    // Arrange
    const fromFirstCapture = binaryCopy('a.har', 'text/plain')
    const fromSecondCapture = binaryCopy('b.har', 'application/pdf')

    // Act
    const records = IncomingRecord.fromCopies([fromFirstCapture, fromSecondCapture])

    // Assert
    expect(
      records.map((record) => ({
        copies: record.copies.map(({ importerAssignedKey }) => importerAssignedKey),
        resource: IncomingRecord.resourceOf(record),
        provisionalLiteral: IncomingRecord.provisionalLiteralOf(record),
        literalReferenceIfDerived: IncomingRecord.literalReferenceIfDerived(record),
      }))
    ).toEqual([
      {
        copies: ['a.har/binary', 'b.har/binary'],
        resource: fromSecondCapture.resource,
        provisionalLiteral: 'Binary/minted/b.har/binary',
        literalReferenceIfDerived: Option.none(),
      },
    ])
  })
})

describe('IncomingRecord.mergeOrder', () => {
  it('should put decoded records before placeholders, each in plan order, a record with a decoded copy counting as decoded', () => {
    // Arrange
    const tyraAs = (
      value: string,
      isPlaceholder: boolean,
      fileName = 'a.har'
    ): ReturnType<typeof copyOf> =>
      copyOf(detached(tyraWire(value)), value, fileName, { isPlaceholder })
    const records = IncomingRecord.fromCopies([
      tyraAs('placeholder-1', true),
      tyraAs('decoded-1', false),
      tyraAs('both', true),
      tyraAs('both', false, 'b.pdf'),
      tyraAs('placeholder-2', true),
      tyraAs('decoded-2', false),
    ])

    // Act
    const inMergeOrder = Arr.sort(records, IncomingRecord.mergeOrder)

    // Assert
    expect(inMergeOrder.map(({ copies: [first] }) => first.importerAssignedKey)).toEqual([
      'a.har/decoded-1',
      'a.har/both',
      'a.har/decoded-2',
      'a.har/placeholder-1',
      'a.har/placeholder-2',
    ])
  })
})

describe('IncomingRecord.resourceOf', () => {
  it('should make the last decoded copy the record, a placeholder copy after it not counting', () => {
    // Arrange
    const record = recordOf([
      tyraCopy('a.har', { gender: 'male' }, 'p'),
      tyraCopy('b.pdf', { gender: 'female' }, 'p'),
      { ...tyraCopy('c.pdf', { gender: 'other' }, 'p'), isPlaceholder: true },
    ])

    // Act
    const resource = IncomingRecord.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should make the last copy the record when every copy is a placeholder', () => {
    // Arrange
    const record = recordOf([
      { ...tyraCopy('a.har', { gender: 'male' }, 'p'), isPlaceholder: true },
      { ...tyraCopy('b.pdf', { gender: 'female' }, 'p'), isPlaceholder: true },
    ])

    // Act
    const resource = IncomingRecord.resourceOf(record)

    // Assert
    expect(resource.resourceType === 'Patient' ? resource.gender : null).toBe('female')
  })

  it('should carry every qualified identifier of every decoded copy, the record copy’s first', () => {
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
      {
        ...tyraCopy(
          'c.pdf',
          {
            identifier: [
              { system: SOURCE, value: 'tyra' },
              { system: 'https://placeholder.example/id', value: 'from-a-reference' },
            ],
          },
          'p'
        ),
        isPlaceholder: true,
      },
    ])

    // Act
    const resource = IncomingRecord.resourceOf(record)

    // Assert
    expect(
      resource.resourceType === 'Patient' ? resource.identifier.map(({ value }) => value) : []
    ).toEqual(['tyra', 'tyra-at-other'])
  })
})

describe('IncomingRecord.provisionalLiteralOf and literalReferenceIfDerived', () => {
  it('should name the record by its record copy’s provisional id, and give it as derived only when it is', () => {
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

describe('IncomingRecord, what its record copy says of it', () => {
  it('should read its provisional id, title, source URL and whether it is a placeholder off its record copy, and name it under any id', () => {
    // Arrange
    const sourceUrl = new URL('https://source.example/fhir/Patient/tyra')
    const placeholder = copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', 'a.har', {
      isPlaceholder: true,
      title: 'Tyra (placeholder)',
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const decoded = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf', {
      title: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      provisionalId: { _tag: 'Derived', id: 'p' },
    })
    const record = recordOf([decoded, placeholder])
    const onlyPlaceholders = recordOf([placeholder])

    // Act / Assert
    expect({
      provisionalId: IncomingRecord.provisionalIdOf(record),
      title: IncomingRecord.titleOf(record),
      sourceUrl: IncomingRecord.sourceUrlOf(record),
      isPlaceholder: [
        IncomingRecord.isPlaceholder(record),
        IncomingRecord.isPlaceholder(onlyPlaceholders),
      ],
      under: IncomingRecord.literalReferenceUnder(record, 'p-1'),
    }).toEqual({
      provisionalId: { _tag: 'Derived', id: 'p' },
      title: 'Tyra Ashford',
      sourceUrl: Option.some(sourceUrl),
      isPlaceholder: [false, true],
      under: 'Patient/p-1',
    })
  })
})

describe('IncomingRecord.originOf', () => {
  it('should list a record under the file set of its last decoded copy, else of its last copy when every copy is a placeholder', () => {
    // Arrange
    const placeholderIn = (fileName: string): ReturnType<typeof copyOf> =>
      copyOf(detached(tyraWire('tyra')), 'rx-1#placeholder', fileName, { isPlaceholder: true })
    const fromA = copyOf(detached(tyraWire('tyra')), 'tyra', 'a.har')
    const fromB = copyOf(detached(tyraWire('tyra')), 'tyra', 'b.pdf')

    // Act
    const origins = {
      decoded: IncomingRecord.originOf(recordOf([fromA, fromB, placeholderIn('c.har')])),
      placeholder: IncomingRecord.originOf(
        recordOf([placeholderIn('c.har'), placeholderIn('d.har')])
      ),
    }

    // Assert
    expect(origins).toEqual({ decoded: fromB.origin, placeholder: placeholderIn('d.har').origin })
  })
})
