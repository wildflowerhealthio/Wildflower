import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Equal, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { OTHER_SOURCE, SOURCE } from '../../testing/import-plan.test-helpers.ts'
import * as RecordKey from './record-key.ts'

/**
 * Covers what a record key is made of: a record's source record id, else the
 * URL a source served it at, else its file-set record's batch-scoped key.
 */

/** The source record id `value` under `system`. */
const sourceRecordIdOf = (
  value: string,
  system: string = SOURCE
): IdentifierAndReference.QualifiedIdentifierType => ({
  ...IdentifierAndReference.makeIdentifier(new URL(system), value),
  system: new URL(system),
  value,
})
const binaryUrl = new URL('https://fhir.example/r4/Binary/report-1')

describe('RecordKey.make', () => {
  it('should key a record by its source record id under its type', () => {
    // Arrange
    const sourceRecordId = sourceRecordIdOf('tyra')

    // Act
    const key = RecordKey.make({
      resourceType: 'Patient',
      sourceRecordId: Option.some(sourceRecordId),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/tyra',
    })

    // Assert
    expect(key).toEqual({
      _tag: 'BySourceRecordId',
      logicalReferenceKey: LogicalReference.key(LogicalReference.make('Patient', sourceRecordId)),
    })
  })

  it('should key a record with no source record id or source URL by its batch-scoped key', () => {
    // Arrange / Act
    const key = RecordKey.make({
      resourceType: 'Binary',
      sourceRecordId: Option.none(),
      sourceUrl: Option.none(),
      batchScopedKey: 'a.har/binary',
    })

    // Assert
    expect(key).toEqual({ _tag: 'ByBatchScopedKey', batchScopedKey: 'a.har/binary' })
  })

  it('should key a record with no source record id that a source served at a URL by that URL', () => {
    // Arrange / Act
    const key = RecordKey.make({
      resourceType: 'Binary',
      sourceRecordId: Option.none(),
      sourceUrl: Option.some(binaryUrl),
      batchScopedKey: 'a.har/binary',
    })

    // Assert
    expect(key).toEqual({ _tag: 'BySourceUrl', sourceUrl: binaryUrl.href })
  })

  it('should key a record by its source record id before its source URL', () => {
    // Arrange / Act
    const [withSourceUrl, withoutSourceUrl] = [Option.some(binaryUrl), Option.none()].map(
      (sourceUrl) =>
        RecordKey.make({
          resourceType: 'Patient',
          sourceRecordId: Option.some(sourceRecordIdOf('tyra')),
          sourceUrl,
          batchScopedKey: 'a.har/tyra',
        })
    )

    // Assert
    expect(withSourceUrl).toEqual(withoutSourceUrl)
  })
})

describe('RecordKey equality', () => {
  it('should take two file-set records to be copies of one source record when their source record ids agree, whatever their batch-scoped keys', () => {
    // Arrange
    const [fromHar, fromPdf] = ['a.har/tyra', 'b.pdf/tyra'].map((batchScopedKey) =>
      RecordKey.make({
        resourceType: 'Patient',
        sourceRecordId: Option.some(sourceRecordIdOf('tyra')),
        sourceUrl: Option.none(),
        batchScopedKey,
      })
    )

    // Act / Assert
    expect(Equal.equals(fromHar, fromPdf)).toBe(true)
  })

  it('should hold two records apart when their source record ids differ in value or system, or their types differ', () => {
    // Arrange
    const keyOf = (
      resourceType: 'Patient' | 'Practitioner',
      sourceRecordId: IdentifierAndReference.QualifiedIdentifierType
    ): RecordKey.Type =>
      RecordKey.make({
        resourceType,
        sourceRecordId: Option.some(sourceRecordId),
        sourceUrl: Option.none(),
        batchScopedKey: 'a.har/tyra',
      })
    const tyra = keyOf('Patient', sourceRecordIdOf('tyra'))

    // Act
    const equalities = [
      keyOf('Patient', sourceRecordIdOf('other')),
      keyOf('Patient', sourceRecordIdOf('tyra', OTHER_SOURCE)),
      keyOf('Practitioner', sourceRecordIdOf('tyra')),
    ].map((other) => Equal.equals(tyra, other))

    // Assert
    expect(equalities).toEqual([false, false, false])
  })

  it('should hold two records with no source record id apart under different batch-scoped keys, however alike their resources', () => {
    // Arrange
    const [first, sameKey, second] = ['a.har/first', 'a.har/first', 'b.pdf/first'].map(
      (batchScopedKey) =>
        RecordKey.make({
          resourceType: 'Patient',
          sourceRecordId: Option.none(),
          sourceUrl: Option.none(),
          batchScopedKey,
        })
    )

    // Act / Assert
    expect([Equal.equals(first, sameKey), Equal.equals(first, second)]).toEqual([true, false])
  })
})

describe('RecordKey equality by source URL', () => {
  it('should take two file-set records to be copies of one source record when a source served both at one URL, whatever their batch-scoped keys', () => {
    // Arrange
    const [fromFirstCapture, fromSecondCapture] = [
      { batchScopedKey: 'a.har/binary', sourceUrl: binaryUrl },
      { batchScopedKey: 'b.har/binary', sourceUrl: new URL(binaryUrl.href) },
    ].map(({ batchScopedKey, sourceUrl }) =>
      RecordKey.make({
        resourceType: 'Binary',
        sourceRecordId: Option.none(),
        sourceUrl: Option.some(sourceUrl),
        batchScopedKey,
      })
    )

    // Act / Assert
    expect(Equal.equals(fromFirstCapture, fromSecondCapture)).toBe(true)
  })

  it('should hold two file-set records apart when a source served them at different URLs', () => {
    // Arrange
    const [first, other] = [binaryUrl, new URL('https://fhir.example/r4/Binary/report-2')].map(
      (sourceUrl) =>
        RecordKey.make({
          resourceType: 'Binary',
          sourceRecordId: Option.none(),
          sourceUrl: Option.some(sourceUrl),
          batchScopedKey: 'a.har/binary',
        })
    )

    // Act / Assert
    expect(Equal.equals(first, other)).toBe(false)
  })
})
