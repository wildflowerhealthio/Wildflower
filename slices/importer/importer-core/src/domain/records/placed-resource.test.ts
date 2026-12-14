import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { DocumentReference, type FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  MetaSource,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as FileSet from '../batch/file-set.ts'
import * as PlacedResource from './placed-resource.ts'

/**
 * Covers the two copy constructors: the importer-assigned key, designation, provisional id and
 * detached resource each gives a copy.
 */

const PICKED_FILE: PickedFile.Type = { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() }

const FILE_SET_ID = FileSet.idOf('har', [PICKED_FILE])

const KEY_PREFIX = FileSet.keyPrefixOf([PICKED_FILE])

/** The placed records of the records `resources`, each keyless one's id minted `minted-<n>`. */
const placedRecordsOf = (
  resources: readonly ReturnType<typeof detached>[]
): readonly DecodedFileSet.PlacedRecord[] => {
  let minted = 0
  const placed = Effect.runSync(
    DecodedFileSet.placedRecordsOf(
      SectionedList.make([
        Section.make(
          'records',
          resources.map((resource, index) => ({
            localKey: `record-${index}`,
            resource,
            sourceUrl: Option.none(),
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
  record,
  provisionalId,
}: DecodedFileSet.PlacedRecord): FhirResourceWithId => ({
  ...record.resource,
  id: provisionalId.id,
})

describe('PlacedResource.fromPlacedRecord', () => {
  it('should give a keyed record its derived id, its importer-assigned key, its literal as its designation, and its resource detached', () => {
    // Arrange
    const [placed] = placedRecordsOf([detached(tyraWire('tyra'))])
    if (placed === undefined) throw new Error('One record places one record')

    // Act
    const copy = PlacedResource.fromPlacedRecord(
      FILE_SET_ID,
      KEY_PREFIX,
      placed,
      underProvisionalId(placed)
    )

    // Assert
    expect(copy).toEqual({
      fileSetId: FILE_SET_ID,
      importerAssignedKey: '0:a.har/record-0',
      designation: `Patient/${placed.provisionalId.id}`,
      isPlaceholder: false,
      resource: placed.record.resource,
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Derived', id: placed.provisionalId.id },
    })
  })

  it('should give a record with no key identifier a minted id, designated by its type and importer-assigned key', () => {
    // Arrange
    const [placed] = placedRecordsOf([
      detached({ resourceType: 'Binary', contentType: 'text/plain' }),
    ])
    if (placed === undefined) throw new Error('One record places one record')

    // Act
    const copy = PlacedResource.fromPlacedRecord(
      FILE_SET_ID,
      KEY_PREFIX,
      placed,
      underProvisionalId(placed)
    )

    // Assert
    expect({
      importerAssignedKey: copy.importerAssignedKey,
      designation: copy.designation,
      provisionalId: copy.provisionalId,
    }).toEqual({
      importerAssignedKey: '0:a.har/record-0',
      designation: 'Binary (0:a.har/record-0)',
      provisionalId: { _tag: 'Minted', id: 'minted-1' },
    })
  })
})

describe('PlacedResource.fromPlacedRecord, the resource', () => {
  it('should hold the resource as the hooks and the stamp left it, detached again', () => {
    // Arrange
    const [placed] = placedRecordsOf([detached(tyraWire('tyra'))])
    if (placed === undefined) throw new Error('One record places one record')
    const stamped = MetaSource.stamp(
      underProvisionalId(placed),
      MetaSource.makeReference('source-file-id')
    )

    // Act
    const copy = PlacedResource.fromPlacedRecord(FILE_SET_ID, KEY_PREFIX, placed, stamped)

    // Assert
    expect(copy.resource).toEqual({ ...stamped, id: null })
  })
})

describe('PlacedResource.fromSourceFile', () => {
  it('should key the source file by its picked file, designate it by the file name, and give it its content-derived id', () => {
    // Arrange
    const sourceFile = Schema.decodeUnknownSync(withMandatoryId(DocumentReference.Schema))({
      resourceType: 'DocumentReference',
      id: 'content-hash',
      status: 'current',
      content: [{ attachment: { contentType: 'application/json' } }],
    })

    // Act
    const copy = PlacedResource.fromSourceFile(FILE_SET_ID, { pickedFile: PICKED_FILE, sourceFile })

    // Assert
    expect(copy).toEqual({
      fileSetId: FILE_SET_ID,
      importerAssignedKey: '0:a.har/source-file/a.har',
      designation: 'a.har',
      isPlaceholder: false,
      resource: { ...sourceFile, id: null },
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Derived', id: 'content-hash' },
    })
  })
})
