/**
 * The DICOM binding of the importer slice (core layer): DICOM tag parsing
 * via the `dicom` file-formats package, FHIR R4 synthesis (Patient,
 * ServiceRequest, ImagingStudy), byte-level `.dcm` detection, and the
 * source-file coding. No DOM, no `fs`, no React.
 *
 * @packageDocumentation
 */
export {
  linkToPatientAndStudy,
  decodeStudy,
  sectionTitle,
  sharedStudyNote,
  sharedStudyNotesOf,
  studyGroupKey,
  studyKey,
  type StudyFile,
} from './decode.ts'
export { detectDicom } from './detect.ts'
export * as DicomDecodeDiagnostics from './dicom-decode-diagnostics.ts'
export { dicomImporter } from './dicom-importer.ts'
export {
  imagingStudyKeyOf,
  orderedInstances,
  patientKeyOf,
  studyIdentifiersOf,
  studySeries,
  toFhirResources,
  type StudyIdentifiers,
  type StudyInstance,
  type StudySeries,
} from './fhir/to-fhir.ts'
export { dicomCalendarDate, dicomInstant } from './fhir/dates.ts'
export {
  defaultDicomSettings,
  type DicomSettings,
  makeDicomSettings,
  runtimeTimeZone,
} from './settings.ts'
export {
  DICOM_PRACTITIONER_NAME_SYSTEM,
  DICOM_SOURCE_FILE_CODE,
  DICOM_SOURCE_FILE_CONTENT_TYPE,
  DICOM_SYSTEM,
  DicomIdentifierSystem,
} from './source-system.ts'
