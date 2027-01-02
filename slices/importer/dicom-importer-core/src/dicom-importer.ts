import { Extension, type IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { DecodeFunction, FileImporter } from '@wildflowerhealthio/importer-fundamentals'
import {
  Array as Arr,
  Effect,
  Option,
  Order,
  pipe,
  Predicate,
  Record as EffectRecord,
} from 'effect'

import {
  decodeStudy,
  linkToPatientAndStudy,
  sharedStudyNotesOf,
  sopInstanceIdentifier,
  studyGroupKey,
} from './decode.ts'
import { detectDicom } from './detect.ts'
import { defaultDicomSettings, type DicomSettings } from './settings.ts'
import { DICOM_SOURCE_FILE_CODE, DICOM_SYSTEM } from './source-system.ts'

const format = 'dicom'

const display = {
  title: 'DICOM image',
  pluralTitle: 'DICOM images',
  description: 'Import a DICOM (.dcm) study — pick every file of it, or its folder.',
}
const sourceFileFormat = {
  coding: { system: DICOM_SYSTEM, code: DICOM_SOURCE_FILE_CODE },
  contentType: 'application/dicom',
  descriptionPrefix: `${display.title}: `,
}

// SKETCH (source files).
// `GRIDFS_FILE_ID_EXTENSION_URL` and the extension stay exactly as they are:
// every `ImagingStudy` instance carries `gridfsFileId`, a `valueString`
// holding the id of the `DocumentReference` that stores that instance's
// file. The OHIF viewer's FHIR extension reads it, and `ohif-server-rust`
// serves `/api/dicom/files/{id}` from `DocumentReference/{id}`. Neither
// changes.
//
// What changes is who writes it: `decodeStudy` (`decode.ts`), where today
// the `linkToSourceFiles` hook `addGridfsFileIds` patched it in after Place
// had minted the source files. `addGridfsFileIds`, `sourceFileIdsByIdentity`
// and `identityKeyOf` go, and the importer is:
//
//   const dicomImporter: FileImporter.Type<DicomSettings, typeof format> = {
//     format,
//     display,
//     detect: detectDicom,
//     defaultSettings: defaultDicomSettings,
//     decode: decodeStudies,
//     notesAcrossFileSets: sharedStudyNotesOf,
//   }
//
// The id is text and no reference, so the plan does not move it, today or
// here. It is right whenever the source file is added under its derived id,
// which every import of the same file does. When the reviewer leaves a
// source file out, or lands it on another stored document, that instance's
// id names nothing.
/**
 * The extension URL on an `ImagingStudy` instance carrying the id of the
 * source file that stores that instance's DICOM file: the link from each
 * imported instance back to the file it was read from.
 *
 * @remarks
 * Per *instance*, which is why a study spanning many files keeps per-file
 * provenance that `meta.source` alone could not carry: `meta.source` names one
 * source file, and a study has as many source files as it has files. A
 * `valueString`, because the OHIF viewer's FHIR extension reads it to fetch the
 * file's bytes.
 */
const GRIDFS_FILE_ID_EXTENSION_URL = 'gridfsFileId'

/**
 * A key two identifiers share exactly when `identifierEquivalence` holds them
 * the same: their `system` and their `value`.
 */
const identityKeyOf = (identifier: IdentifierAndReference.IdentifierType): string =>
  JSON.stringify([identifier.system?.href ?? null, identifier.value ?? null])

/**
 * The id of each source file, by the key ({@link identityKeyOf}) of its
 * `masterIdentifier`: the smallest id when two files carry the same one, so the
 * choice does not depend on the order they were picked in.
 */
const sourceFileIdsByIdentity = (
  sourceFiles: readonly FileImporter.PickedSourceFile[]
): EffectRecord.ReadonlyRecord<string, string> =>
  pipe(
    sourceFiles,
    Arr.filterMap(({ sourceFile }) =>
      Option.map(Option.fromNullable(sourceFile.masterIdentifier), (master) => ({
        identityKey: identityKeyOf(master),
        sourceFileId: sourceFile.id,
      }))
    ),
    Arr.groupBy(({ identityKey }) => identityKey),
    EffectRecord.map((group) =>
      Arr.min(
        Arr.map(group, ({ sourceFileId }) => sourceFileId),
        Order.string
      )
    )
  )

/**
 * The study's `ImagingStudy` with each instance's `gridfsFileId` set to the
 * source file storing its file; any other resource as it is. The DICOM
 * importer's `linkToSourceFiles`.
 *
 * @param resource - One resource of the study, under its provisional id
 * @param sourceFiles - Each picked file of the study and its source file, its
 *   `masterIdentifier` the file's SOP Instance UID
 * @returns The resource, or a `SourceFileNotFound` for the first instance whose
 *   SOP Instance UID no source file carries
 *
 * @remarks
 * Reads only FHIR: an instance's `uid` is its file's SOP Instance UID, which is
 * what that file's source file carries as its `masterIdentifier`. The decode
 * built every instance from one of these files, so an instance no source file
 * matches fails the study, which Place reports as unreadable. A
 * `gridfsFileId` already on an instance is replaced; any other extension is
 * kept.
 */
const addGridfsFileIds = (
  resource: FhirResourceWithId,
  sourceFiles: readonly FileImporter.PickedSourceFile[]
): Effect.Effect<FhirResourceWithId, FileImporter.SourceFileNotFound> => {
  if (resource.resourceType !== 'ImagingStudy') return Effect.succeed(resource)
  const sourceFileIds = sourceFileIdsByIdentity(sourceFiles)
  return Effect.map(
    Effect.forEach(resource.series, (series) =>
      Effect.map(
        Effect.forEach(series.instance, (instance) => {
          const identifier = sopInstanceIdentifier(instance.uid)
          return Option.match(EffectRecord.get(sourceFileIds, identityKeyOf(identifier)), {
            onNone: () => Effect.fail(new FileImporter.SourceFileNotFound({ identifier })),
            onSome: (sourceFileId) =>
              Effect.succeed({
                ...instance,
                extension: [
                  ...instance.extension.filter(
                    Predicate.not(Extension.hasUrl(GRIDFS_FILE_ID_EXTENSION_URL))
                  ),
                  { ...Extension.emptyAt(GRIDFS_FILE_ID_EXTENSION_URL), valueString: sourceFileId },
                ],
              }),
          })
        }),
        (instance) => ({ ...series, instance })
      )
    ),
    (series) => ({ ...resource, series })
  )
}

/** Each study the format claimed, decoded as its own set. */
const decodeStudies = DecodeFunction.make({
  format,
  groupBy: studyGroupKey,
  decodeFileSet: decodeStudy,
})

/**
 * The DICOM importer: a pick of `.dcm` files in, one `ImagingStudy` per study
 * out.
 *
 * @remarks
 * The one format so far that states a `groupBy`: a study's files are not
 * independent — each states one instance of a study whose counts, modality set
 * and earliest `started` only the whole set knows. Its source files link to what
 * the study decoded to, because a DICOM file is a clinical document and
 * belongs in its patient's record, and its `linkToSourceFiles`
 * ({@link addGridfsFileIds}) points each `ImagingStudy` instance at the source
 * file storing its file.
 */
const dicomImporter: FileImporter.Type<DicomSettings, typeof format> = {
  format,
  display,
  detect: detectDicom,
  defaultSettings: defaultDicomSettings,
  sourceFileFormat,
  linkSourceFile: linkToPatientAndStudy,
  linkToSourceFiles: addGridfsFileIds,
  decode: decodeStudies,
  notesAcrossFileSets: sharedStudyNotesOf,
}

export { addGridfsFileIds, dicomImporter, GRIDFS_FILE_ID_EXTENSION_URL }
