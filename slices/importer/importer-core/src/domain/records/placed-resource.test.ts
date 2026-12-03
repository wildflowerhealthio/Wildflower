import { withMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import { DocumentReference } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  type PickedFile,
  Section,
  SectionedList,
} from '@wildflowerhealthio/importer-fundamentals'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached, tyraWire } from '../../testing/import-plan.test-helpers.ts'
import * as FileSetOrigin from './file-set-origin.ts'
import * as PlacedResource from './placed-resource.ts'

/**
 * Covers the two copy constructors: the importer-assigned key, title, provisional id and
 * detached resource each gives a copy.
 */

const PICKED_FILE: PickedFile.Type = { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() }

const ORIGIN: FileSetOrigin.Type = FileSetOrigin.fromFileSet('har', {
  pickedFiles: [DecodedFileSet.unidentified(PICKED_FILE)],
  sectionedList: SectionedList.empty(),
  notes: [],
})

/** The placed rows of the records `resources`, keyed under the origin's prefix, each id minted `minted-<n>`. */
const placedRowsOf = (
  resources: readonly ReturnType<typeof detached>[]
): readonly DecodedFileSet.PlacedRow[] => {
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
  return SectionedList.rows(DecodedFileSet.placedRowsOf(placed, FileSetOrigin.keyPrefixOf(ORIGIN)))
}

describe('PlacedResource.fromPlacedRow', () => {
  it('should give a keyed record its derived id, its importer-assigned key, its literal as its title, and its resource detached', () => {
    // Arrange
    const [row] = placedRowsOf([detached(tyraWire('tyra'))])
    if (row === undefined) throw new Error('One record places one row')

    // Act
    const copy = PlacedResource.fromPlacedRow(ORIGIN, row)

    // Assert
    expect({ ...copy, resource: copy.resource.id }).toEqual({
      origin: ORIGIN,
      importerAssignedKey: '0:a.har/record-0',
      title: `Patient/${row.placed.provisionalId.id}`,
      isPlaceholder: false,
      resource: null,
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Derived', id: row.placed.provisionalId.id },
    })
    expect(PlacedResource.hasDerivedProvisionalId(copy)).toBe(true)
  })

  it('should give a record with no key identifier a minted id, titled by its type and importer-assigned key', () => {
    // Arrange
    const [row] = placedRowsOf([detached({ resourceType: 'Binary', contentType: 'text/plain' })])
    if (row === undefined) throw new Error('One record places one row')

    // Act
    const copy = PlacedResource.fromPlacedRow(ORIGIN, row)

    // Assert
    expect({
      importerAssignedKey: copy.importerAssignedKey,
      title: copy.title,
      provisionalId: copy.provisionalId,
      hasDerivedProvisionalId: PlacedResource.hasDerivedProvisionalId(copy),
    }).toEqual({
      importerAssignedKey: '0:a.har/record-0',
      title: 'Binary (0:a.har/record-0)',
      provisionalId: { _tag: 'Minted', id: 'minted-1' },
      hasDerivedProvisionalId: false,
    })
  })
})

describe('PlacedResource.fromSourceFile', () => {
  it('should key the source file by its picked file, title it by the file name, and give it its content-derived id', () => {
    // Arrange
    const sourceFile = Schema.decodeUnknownSync(withMandatoryId(DocumentReference.Schema))({
      resourceType: 'DocumentReference',
      id: 'content-hash',
      status: 'current',
      content: [{ attachment: { contentType: 'application/json' } }],
    })

    // Act
    const copy = PlacedResource.fromSourceFile(ORIGIN, { pickedFile: PICKED_FILE, sourceFile })

    // Assert
    expect(copy).toEqual({
      origin: ORIGIN,
      importerAssignedKey: '0:a.har/source-file/a.har',
      title: 'a.har',
      isPlaceholder: false,
      resource: { ...sourceFile, id: null },
      sourceUrl: Option.none(),
      provisionalId: { _tag: 'Derived', id: 'content-hash' },
    })
    expect(PlacedResource.hasDerivedProvisionalId(copy)).toBe(true)
  })
})
