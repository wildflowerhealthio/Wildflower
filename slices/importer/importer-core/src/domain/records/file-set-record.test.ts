import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { DocumentReference, type FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodedResource,
  MetaSource,
  type PickedFile,
  Section,
  SectionedList,
  FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { DateTime, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as FileSet from '../batch/file-set.ts'
import * as FileSetRecord from './file-set-record.ts'

/**
 * Covers the two constructors: the batch-scoped key, designation, provisional id and
 * detached resource each gives a file-set record.
 */

const PICKED_FILE: PickedFile.Type = {
  id: '0:a.har',
  fileName: 'a.har',
  bytes: new Uint8Array(),
  lastModified: Option.none(),
}

const FILE_SET_ID = FileSetId.make('har', [PICKED_FILE])

const FILE_SET_AS_OF = Option.some(DateTime.unsafeMake('2026-10-31T15:00:00Z'))

const KEY_PREFIX = FileSet.keyPrefixOf([PICKED_FILE])

/** The records `resources` with their provisional ids, each id of one with no source record id minted `minted-<n>`. */
const recordsWithProvisionalIdsOf = (
  resources: readonly ReturnType<typeof detached>[]
): readonly DecodedFileSet.RecordWithProvisionalId[] => {
  let minted = 0
  const placed = Effect.runSync(
    DecodedFileSet.recordsWithProvisionalIdsOf(
      SectionedList.make([
        Section.make(
          'records',
          resources.map((resource, index) => ({
            fileSetScopedKey: `record-${index}`,
            resource,
            sourceUrl: Option.none(),
            sourceRecordId: DecodedResource.firstIdentifierOf(resource),
          }))
        ),
      ]),
      () => {
        minted += 1
        return `minted-${minted}`
      }
    )
  )
  return SectionedList.rows(placed)
}

/** The resource of `placed` under its provisional id, as the format's hooks are given it. */
const underProvisionalId = ({
  resource,
  provisionalId,
}: DecodedFileSet.RecordWithProvisionalId): FhirResourceWithId => ({
  ...resource,
  id: provisionalId.id,
})

describe('FileSetRecord.fromRecordWithProvisionalId', () => {
  it('should give a keyed record its derived id, its batch-scoped key, its literal as its designation, and its resource detached', () => {
    // Arrange
    const [placed] = recordsWithProvisionalIdsOf([detached(tyraWire('tyra'))])
    if (placed === undefined) throw new Error('One record places one record')

    // Act
    const fileSetRecord = FileSetRecord.fromRecordWithProvisionalId(
      FILE_SET_ID,
      FILE_SET_AS_OF,
      KEY_PREFIX,
      placed,
      underProvisionalId(placed)
    )

    // Assert
    expect(fileSetRecord).toEqual({
      fileSetId: FILE_SET_ID,
      fileSetAsOf: FILE_SET_AS_OF,
      batchScopedKey: '0:a.har/record-0',
      designation: `Patient/${placed.provisionalId.id}`,
      isImplied: false,
      resource: placed.resource,
      sourceUrl: Option.none(),
      sourceRecordId: DecodedResource.firstIdentifierOf(placed.resource),
      provisionalId: { _tag: 'Derived', id: placed.provisionalId.id },
    })
  })

  it('should give a record with no source record id a minted id, designated by its type and batch-scoped key', () => {
    // Arrange
    const [placed] = recordsWithProvisionalIdsOf([
      detached({ resourceType: 'Binary', contentType: 'text/plain' }),
    ])
    if (placed === undefined) throw new Error('One record places one record')

    // Act
    const fileSetRecord = FileSetRecord.fromRecordWithProvisionalId(
      FILE_SET_ID,
      FILE_SET_AS_OF,
      KEY_PREFIX,
      placed,
      underProvisionalId(placed)
    )

    // Assert
    expect({
      batchScopedKey: fileSetRecord.batchScopedKey,
      designation: fileSetRecord.designation,
      provisionalId: fileSetRecord.provisionalId,
    }).toEqual({
      batchScopedKey: '0:a.har/record-0',
      designation: 'Binary (0:a.har/record-0)',
      provisionalId: { _tag: 'Minted', id: 'minted-1' },
    })
  })
})

describe('FileSetRecord.fromRecordWithProvisionalId, the resource', () => {
  it('should hold the resource as the hooks and the stamp left it, detached again', () => {
    // Arrange
    const [placed] = recordsWithProvisionalIdsOf([detached(tyraWire('tyra'))])
    if (placed === undefined) throw new Error('One record places one record')
    const stamped = MetaSource.stamp(
      underProvisionalId(placed),
      MetaSource.makeReference('source-file-id')
    )

    // Act
    const fileSetRecord = FileSetRecord.fromRecordWithProvisionalId(
      FILE_SET_ID,
      FILE_SET_AS_OF,
      KEY_PREFIX,
      placed,
      stamped
    )

    // Assert
    expect(fileSetRecord.resource).toEqual({ ...stamped, id: null })
  })
})

describe('FileSetRecord.fromSourceFile', () => {
  it('should key the source file by its picked file, designate it by the file name, and give it its content-derived id', () => {
    // Arrange
    const sourceFile = Schema.decodeUnknownSync(withMandatoryId(DocumentReference.Schema))({
      resourceType: 'DocumentReference',
      id: 'content-hash',
      status: 'current',
      content: [{ attachment: { contentType: 'application/json' } }],
    })

    // Act
    const fileSetRecord = FileSetRecord.fromSourceFile(FILE_SET_ID, FILE_SET_AS_OF, {
      pickedFile: PICKED_FILE,
      sourceFile,
    })

    // Assert
    expect(fileSetRecord).toEqual({
      fileSetId: FILE_SET_ID,
      fileSetAsOf: FILE_SET_AS_OF,
      batchScopedKey: '0:a.har/source-file/a.har',
      designation: 'a.har',
      isImplied: false,
      resource: { ...sourceFile, id: null },
      sourceUrl: Option.none(),
      sourceRecordId: DecodedResource.firstIdentifierOf({ ...sourceFile, id: null }),
      provisionalId: { _tag: 'Derived', id: 'content-hash' },
    })
  })
})
