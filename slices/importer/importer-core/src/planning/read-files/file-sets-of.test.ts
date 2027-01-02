import { writeDicom } from '@wildflowerhealthio/dicom/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  DecodedFileSet,
  DecodedResource,
  FileImporter,
  FileSetNote,
  type FormatDecode,
  PickedFile,
  Section,
  SectionedList,
  FileSetId,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, DateTime, Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { fileSetRecordsOf, FileSet, type FileSetRecord } from '../../domain/index.ts'
import { formatRegistry } from '../../formats/index.ts'
import {
  detached,
  NAMES,
  samplePrescriptionWire,
  sampleTyraWire,
} from '../../testing/import-plan.test-helpers.ts'
import {
  decodedOf,
  PICKED_FILE,
  placedFileSetRecordsOf,
  sourceFileFormat,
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
    const decoded = decodedOf([['tyra', detached(sampleTyraWire)]])

    // Act
    const fileSets = await Effect.runPromise(fileSetsOf({ sourceFileFormat }, null, decoded))

    // Assert
    expect({
      formats: fileSets.map(({ format }) => format),
      fileSetIds: fileSetRecordsOf({ fileSets }).map(({ fileSetId }) => fileSetId),
    }).toEqual({
      formats: ['har'],
      fileSetIds: Arr.replicate(FileSetId.make('har', [PICKED_FILE]), 2),
    })
  })

  it('should put the latest of its `asOfTimes` on every file-set record of a file set, and none when it has none', async () => {
    // Arrange
    const undated = decodedOf([['tyra', detached(sampleTyraWire)]])
    const latest = DateTime.unsafeMake('2026-11-30T15:00:00Z')
    const dated = {
      ...undated,
      fileSets: undated.fileSets.map((fileSet) => ({
        ...fileSet,
        asOfTimes: [
          DateTime.unsafeMake('2026-10-31T15:00:00Z'),
          latest,
          DateTime.unsafeMake('2026-11-01T15:00:00Z'),
        ],
      })),
    }
    const asOfsOf = async (decoded: typeof undated): Promise<readonly unknown[]> =>
      (await Effect.runPromise(placedFileSetRecordsOf({ sourceFileFormat }, decoded))).map(
        ({ fileSetAsOf }) => fileSetAsOf
      )

    // Act and assert — its source file, then its Patient
    expect(await asOfsOf(dated)).toEqual([Option.some(latest), Option.some(latest)])
    expect(await asOfsOf(undated)).toEqual([Option.none(), Option.none()])
  })

  it('should read a file set as its source file, then its records, then its implied records, all detached', async () => {
    // Arrange
    const decoded = decodedOf([
      ['tyra', detached(sampleTyraWire)],
      ['rx-1', detached(samplePrescriptionWire)],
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
        provisionalId: 'Minted',
      },
    ])
  })

  it('should keep each reference between a set’s records as decoded', async () => {
    // Arrange
    const decoded = decodedOf([
      ['tyra', detached(sampleTyraWire)],
      ['rx-1', detached(samplePrescriptionWire)],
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
    const goodFile = await Effect.runPromise(
      PickedFile.precomputeContentHash({
        id: '0:good.test',
        fileName: 'good.test',
        bytes: new Uint8Array([1]),
        lastModified: Option.none(),
      })
    )
    const badFile = await Effect.runPromise(
      PickedFile.precomputeContentHash({
        id: '1:bad.test',
        fileName: 'bad.test',
        bytes: new Uint8Array([2]),
        lastModified: Option.none(),
      })
    )
    const setOf = (
      pickedFile: PickedFile.WithContentHash,
      fileSetScopedKey: string,
      wire: object,
      note: string
    ): DecodedFileSet.Type<PickedFile.WithContentHash> => ({
      pickedFiles: [DecodedFileSet.unidentified(pickedFile)],
      sectionedList: SectionedList.make([
        Section.make('records', [
          {
            fileSetScopedKey,
            resource: detached(wire),
            sourceUrl: Option.none(),
            sourceRecordId: DecodedResource.firstIdentifierOf(detached(wire)),
          },
        ]),
      ]),
      notes: [FileSetNote.routine(note)],
      asOfTimes: [],
      answeredDecodeDiagnosticQuestions: [],
    })
    const decoded: FormatDecode.Decoded<'har', PickedFile.WithContentHash> = {
      format: 'har',
      files: [goodFile, badFile],
      fileSets: [
        setOf(goodFile, 'tyra', sampleTyraWire, 'good set'),
        setOf(badFile, 'rx-1', samplePrescriptionWire, 'bad set'),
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

    // Act
    const fileSets = await Effect.runPromise(fileSetsOf(failingOnPrescriptions, null, decoded))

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

/** One file of a two-file DICOM study, named by its instance, at batch position `instance - 1`, hashed. */
const studyFile = (instance: number): Effect.Effect<PickedFile.WithContentHash> =>
  PickedFile.precomputeContentHash({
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
    lastModified: Option.none(),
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
      Effect.flatMap(Effect.all([studyFile(1), studyFile(2)]), (files) =>
        dicom.decode(files, dicom.defaultSettings)
      )
    )

    // Act
    const fileSets = await Effect.runPromise(fileSetsOf(dicom, dicom.defaultSettings, decoded))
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
