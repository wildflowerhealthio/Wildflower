import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  FileImporter,
  FileSetNote,
  type FormatDecode,
  type PickedFile,
  Section,
  SectionedList,
  FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ContentHashes, fileSetRecordsOf, FileSet, type FileSetRecord } from '../../domain/index.ts'
import { formatRegistry } from '../../formats/index.ts'
import {
  decodedOf,
  detached,
  NAMES,
  PICKED_FILE,
  placedFileSetRecordsOf,
  prescriptionWire,
  sourceFileFormat,
  tyraWire,
} from '../../testing/plan-import.test-helpers.ts'
import { fileSetsOf } from './file-sets-of.ts'

/**
 * Covers reading a format's decode as file sets: each file set placed,
 * linked and stamped by Place's own steps, no reference between its
 * records resolved.
 */

describe('fileSetsOf', () => {
  it('should carry its decode’s format, and every file-set record should name its file set by its id', async () => {
    // Arrange
    const decoded = decodedOf([['tyra', detached(tyraWire)]])
    const contentHashes = await Effect.runPromise(ContentHashes.of(decoded.files))

    // Act
    const fileSets = await Effect.runPromise(
      fileSetsOf({ sourceFileFormat }, null, contentHashes, decoded)
    )

    // Assert
    expect({
      formats: fileSets.map(({ format }) => format),
      fileSetIds: fileSetRecordsOf({ fileSets }).map(({ fileSetId }) => fileSetId),
    }).toEqual({
      formats: ['har'],
      fileSetIds: Arr.replicate(FileSetId.make('har', [PICKED_FILE]), 2),
    })
  })

  it('should read a file set as its source file, then its records, then its implied records, all detached', async () => {
    // Arrange
    const decoded = decodedOf([
      ['tyra', detached(tyraWire)],
      ['rx-1', detached(prescriptionWire)],
    ])

    // Act
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, decoded)
    )

    // Assert
    expect(
      fileSetRecords.map(({ batchScopedKey, resource, isImplied, provisionalId }) => ({
        batchScopedKey,
        resourceType: resource.resourceType,
        id: resource.id,
        isImplied,
        provisionalId: provisionalId._tag,
      }))
    ).toEqual([
      {
        batchScopedKey: '0:a.test/source-file/a.test',
        resourceType: 'DocumentReference',
        id: null,
        isImplied: false,
        provisionalId: 'Derived',
      },
      {
        batchScopedKey: '0:a.test/tyra',
        resourceType: 'Patient',
        id: null,
        isImplied: false,
        provisionalId: 'Derived',
      },
      {
        batchScopedKey: '0:a.test/rx-1',
        resourceType: 'MedicationRequest',
        id: null,
        isImplied: false,
        provisionalId: 'Derived',
      },
      {
        batchScopedKey: `0:a.test/rx-1#placeholder:Practitioner|${NAMES}|Dr. Brown`,
        resourceType: 'Practitioner',
        id: null,
        isImplied: true,
        provisionalId: 'Derived',
      },
    ])
  })

  it('should keep each reference between a set’s records as decoded', async () => {
    // Arrange
    const decoded = decodedOf([
      ['tyra', detached(tyraWire)],
      ['rx-1', detached(prescriptionWire)],
    ])

    // Act
    const fileSetRecords = await Effect.runPromise(
      placedFileSetRecordsOf({ sourceFileFormat }, decoded)
    )

    // Assert
    const prescription = fileSetRecords.find(
      ({ resource }) => resource.resourceType === 'MedicationRequest'
    )
    expect(
      prescription?.resource.resourceType === 'MedicationRequest'
        ? prescription.resource.subject
        : null
    ).toMatchObject({
      reference: null,
      type: 'Patient',
      identifier: { value: 'tyra' },
    })
  })

  it('should read a set Place cannot finish as unreadable, keeping the other sets’ file-set records and notes', async () => {
    // Arrange
    const goodFile: PickedFile.Type = {
      id: '0:good.test',
      fileName: 'good.test',
      bytes: new Uint8Array([1]),
    }
    const badFile: PickedFile.Type = {
      id: '1:bad.test',
      fileName: 'bad.test',
      bytes: new Uint8Array([2]),
    }
    const setOf = (
      pickedFile: PickedFile.Type,
      fileSetScopedKey: string,
      wire: object,
      note: string
    ): DecodedFileSet.Type => ({
      pickedFiles: [DecodedFileSet.unidentified(pickedFile)],
      sectionedList: SectionedList.make([
        Section.make('records', [
          { fileSetScopedKey, resource: detached(wire), sourceUrl: Option.none() },
        ]),
      ]),
      notes: [FileSetNote.routine(note)],
    })
    const decoded: FormatDecode.Decoded<'har'> = {
      format: 'har',
      files: [goodFile, badFile],
      fileSets: [
        setOf(goodFile, 'tyra', tyraWire, 'good set'),
        setOf(badFile, 'rx-1', prescriptionWire, 'bad set'),
      ],
      unreadableFiles: [],
      unreadableFileSets: [],
    }
    const missingFile = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
      system: 'urn:ietf:rfc:3986',
      value: 'urn:oid:1.2.3',
    })
    const failingOnPrescriptions = {
      sourceFileFormat,
      linkToSourceFiles: (
        resource: FhirResourceWithId
      ): Effect.Effect<FhirResourceWithId, FileImporter.SourceFileNotFound> =>
        resource.resourceType === 'MedicationRequest'
          ? Effect.fail(new FileImporter.SourceFileNotFound({ identifier: missingFile }))
          : Effect.succeed(resource),
    }

    const contentHashes = await Effect.runPromise(ContentHashes.of(decoded.files))

    // Act
    const fileSets = await Effect.runPromise(
      fileSetsOf(failingOnPrescriptions, null, contentHashes, decoded)
    )

    // Assert
    expect(
      fileSets.map((fileSet) =>
        FileSet.isRead(fileSet)
          ? {
              format: fileSet.format,
              pickedFiles: fileSet.pickedFiles,
              records: fileSet.records.map(({ batchScopedKey }) => batchScopedKey),
              notes: fileSet.notes,
            }
          : { format: fileSet.format, pickedFiles: fileSet.pickedFiles, error: fileSet.error._tag }
      )
    ).toEqual([
      {
        format: 'har',
        pickedFiles: [goodFile],
        records: ['0:good.test/source-file/good.test', '0:good.test/tyra'],
        notes: [FileSetNote.routine('good set')],
      },
      { format: 'har', pickedFiles: [badFile], error: 'SourceFileNotFound' },
    ])
  })
})

/** One file of a two-file DICOM study, named by its instance, at batch position `instance - 1`. */
const studyFile = (instance: number): PickedFile.Type => ({
  id: `${instance - 1}:scan-${instance}.dcm`,
  fileName: `scan-${instance}.dcm`,
  bytes: writeDicom({
    StudyInstanceUID: '1.2.3.4.5',
    SeriesInstanceUID: '1.2.3.4.5.1',
    SOPInstanceUID: `1.2.3.4.5.1.${instance}`,
    InstanceNumber: instance,
    SOPClassUID: '1.2.840.10008.5.1.4.1.1.2',
    PatientName: { family: 'Doe', given: 'John', text: 'Doe John' },
    PatientID: 'P001',
    Modality: 'CT',
  }),
})

/** The file-set record of `resourceType` among `fileSetRecords`. */
const fileSetRecordOfType = (
  fileSetRecords: readonly FileSetRecord.Type[],
  resourceType: string
): FileSetRecord.Type => {
  const found = fileSetRecords.find(({ resource }) => resource.resourceType === resourceType)
  if (found === undefined) throw new Error(`No ${resourceType} file-set record`)
  return found
}

describe('fileSetsOf over the DICOM importer', () => {
  it('should run the format’s hooks on the ids placing decided and stamp every record with the set’s smallest source file', async () => {
    // Arrange
    const dicom = formatRegistry.dicom
    const decoded = await Effect.runPromise(
      dicom.decode([studyFile(1), studyFile(2)], dicom.defaultSettings)
    )
    const contentHashes = await Effect.runPromise(ContentHashes.of(decoded.files))

    // Act
    const fileSets = await Effect.runPromise(
      fileSetsOf(dicom, dicom.defaultSettings, contentHashes, decoded)
    )
    const fileSetRecords = fileSetRecordsOf({ fileSets })

    // Assert
    const sourceFiles = fileSetRecords.filter(
      ({ resource }) => resource.resourceType === 'DocumentReference'
    )
    const patient = fileSetRecordOfType(fileSetRecords, 'Patient')
    const study = fileSetRecordOfType(fileSetRecords, 'ImagingStudy')
    const sourceFileIds = sourceFiles.map(({ provisionalId }) => provisionalId.id)
    expect({
      read: fileSets.map(FileSet.isRead),
      sourceFiles: sourceFiles.map(({ resource }) =>
        resource.resourceType === 'DocumentReference'
          ? [
              resource.subject?.reference,
              resource.context?.related.map(({ reference }) => reference),
            ]
          : []
      ),
      gridfsFileIds:
        study.resource.resourceType === 'ImagingStudy'
          ? study.resource.series[0]?.instance.map(({ extension }) => extension[0]?.valueString)
          : [],
      sources: [
        ...new Set(
          fileSetRecords
            .filter(({ resource }) => resource.resourceType !== 'DocumentReference')
            .map(({ resource }) => resource.meta?.source)
        ),
      ],
    }).toEqual({
      read: [true],
      sourceFiles: sourceFiles.map(() => [
        `Patient/${patient.provisionalId.id}`,
        [`ImagingStudy/${study.provisionalId.id}`],
      ]),
      gridfsFileIds: sourceFileIds,
      sources: [`DocumentReference/${sourceFileIds.toSorted()[0]}`],
    })
  })
})
