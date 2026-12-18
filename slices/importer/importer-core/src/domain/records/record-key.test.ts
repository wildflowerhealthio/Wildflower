import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Equal, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached, OTHER_SOURCE, SOURCE, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as RecordKey from './record-key.ts'

/**
 * Covers what a record key is made of: a record's key identifier, else the
 * URL a source served it at, else its file-set record's batch-scoped key.
 */

const binary = detached({ resourceType: 'Binary', contentType: 'text/plain' })
const binaryUrl = new URL('https://fhir.example/r4/Binary/report-1')

describe('RecordKey.make', () => {
  it('should key a record by its key identifier under its type', () => {
    // Arrange
    const tyra = detached(tyraWire('tyra'))

    // Act
    const key = RecordKey.make({
      resource: tyra,
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })

    // Assert
    expect(key).toEqual({
      _tag: 'ByIdentifier',
      logicalReferenceKey: LogicalReference.key(
        LogicalReference.make('Patient', Option.getOrThrow(DetachedResource.keyIdentifierOf(tyra)))
      ),
    })
  })

  it('should key a record with no key identifier or source URL by its batch-scoped key', () => {
    // Arrange / Act
    const key = RecordKey.make({
      resource: binary,
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/binary',
    })

    // Assert
    expect(key).toEqual({ _tag: 'ByBatchScopedKey', batchScopedKey: 'a.har/binary' })
  })

  it('should key a record with no key identifier that a source served at a URL by that URL', () => {
    // Arrange / Act
    const key = RecordKey.make({
      resource: binary,
      sourceUrl: Option.some(binaryUrl),
      batchScopedKey: 'a.har/binary',
    })

    // Assert
    expect(key).toEqual({ _tag: 'BySourceUrl', sourceUrl: binaryUrl.href })
  })

  it('should key a record by its key identifier before its source URL', () => {
    // Arrange
    const tyra = detached(tyraWire('tyra'))

    // Act
    const [withSourceUrl, withoutSourceUrl] = [Option.some(binaryUrl), Option.none()].map(
      (sourceUrl) => RecordKey.make({ resource: tyra, sourceUrl, batchScopedKey: 'a.har/tyra' })
    )

    // Assert
    expect(withSourceUrl).toEqual(withoutSourceUrl)
  })
})

describe('RecordKey equality', () => {
  it('should take two file-set records to be about one entity when their key identifiers agree, whatever their batch-scoped keys and other fields', () => {
    // Arrange
    const fromHar = RecordKey.make({
      resource: detached(tyraWire('tyra')),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })
    const fromPdf = RecordKey.make({
      resource: detached(tyraWire('tyra', { gender: 'female' })),
      sourceUrl: Option.none(),
      batchScopedKey: 'b.pdf/tyra',
    })

    // Act / Assert
    expect(Equal.equals(fromHar, fromPdf)).toBe(true)
  })

  it('should hold two records keyed by identifier apart when their key identifiers differ in value or system', () => {
    // Arrange
    const tyra = RecordKey.make({
      resource: detached(tyraWire('tyra')),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })
    const otherValue = RecordKey.make({
      resource: detached(tyraWire('other')),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })
    const otherSystem = RecordKey.make({
      resource: detached(tyraWire('tyra', {}, OTHER_SOURCE)),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })

    // Act / Assert
    expect([Equal.equals(tyra, otherValue), Equal.equals(tyra, otherSystem)]).toEqual([
      false,
      false,
    ])
  })

  it('should hold two records keyed by a batch-scoped key one only under one such key', () => {
    // Arrange
    const first = RecordKey.make({
      resource: binary,
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/first',
    })
    const sameKey = RecordKey.make({
      resource: binary,
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/first',
    })
    const second = RecordKey.make({
      resource: binary,
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/second',
    })

    // Act / Assert
    expect([Equal.equals(first, sameKey), Equal.equals(first, second)]).toEqual([true, false])
  })
})

describe('RecordKey equality by source URL', () => {
  it('should take two file-set records to be about one entity when a source served both at one URL, whatever their batch-scoped keys', () => {
    // Arrange
    const fromFirstCapture = RecordKey.make({
      resource: binary,
      sourceUrl: Option.some(binaryUrl),
      batchScopedKey: 'a.har/binary',
    })
    const fromSecondCapture = RecordKey.make({
      resource: detached({ resourceType: 'Binary', contentType: 'application/pdf' }),
      sourceUrl: Option.some(new URL(binaryUrl.href)),
      batchScopedKey: 'b.har/binary',
    })

    // Act / Assert
    expect(Equal.equals(fromFirstCapture, fromSecondCapture)).toBe(true)
  })

  it('should hold two file-set records apart when a source served them at different URLs', () => {
    // Arrange
    const first = RecordKey.make({
      resource: binary,
      sourceUrl: Option.some(binaryUrl),
      batchScopedKey: 'a.har/binary',
    })
    const other = RecordKey.make({
      resource: binary,
      sourceUrl: Option.some(new URL('https://fhir.example/r4/Binary/report-2')),
      batchScopedKey: 'a.har/binary',
    })

    // Act / Assert
    expect(Equal.equals(first, other)).toBe(false)
  })
})

describe('RecordKey.logicalReferenceIfKeyedByIdentifier', () => {
  it('should give the key identifier of a record keyed by identifier under its type, and nothing for one with no key identifier', () => {
    // Arrange
    const tyra = detached(tyraWire('tyra'))

    // Act
    const logicalReferences = [tyra, binary].map(RecordKey.logicalReferenceIfKeyedByIdentifier)

    // Assert
    expect(logicalReferences).toEqual([
      Option.some(
        LogicalReference.make('Patient', Option.getOrThrow(DetachedResource.keyIdentifierOf(tyra)))
      ),
      Option.none(),
    ])
  })
})

/** A record key of any kind, among a few whose parts repeat across the kinds: a batch-scoped key spelt as a source URL, one identifier value in two systems. */
const recordKeyArbitrary: fc.Arbitrary<RecordKey.Type> = fc
  .record({
    keyIdentifier: fc.option(
      fc.record({
        system: fc.constantFrom(SOURCE, OTHER_SOURCE),
        value: fc.constantFrom('tyra', binaryUrl.href),
      }),
      { nil: undefined }
    ),
    sourceUrl: fc.option(
      fc.constantFrom(binaryUrl, new URL('https://fhir.example/r4/Binary/report-2')),
      { nil: undefined }
    ),
    batchScopedKey: fc.constantFrom('a.har/tyra', binaryUrl.href),
  })
  .map(({ keyIdentifier, sourceUrl, batchScopedKey }) =>
    RecordKey.make({
      resource:
        keyIdentifier === undefined
          ? binary
          : detached(tyraWire(keyIdentifier.value, {}, keyIdentifier.system)),
      sourceUrl: Option.fromNullable(sourceUrl),
      batchScopedKey,
    })
  )

describe('RecordKey.textOf', () => {
  it('should give two keys one text exactly when they are equal, whatever kind each is', () => {
    fc.assert(
      fc.property(recordKeyArbitrary, recordKeyArbitrary, (left, right) => {
        // Act
        const haveOneText = RecordKey.textOf(left) === RecordKey.textOf(right)

        // Assert
        expect(haveOneText).toBe(Equal.equals(left, right))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
