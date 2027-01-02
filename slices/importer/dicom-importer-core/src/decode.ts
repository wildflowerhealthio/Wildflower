import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * What makes a set of picked `.dcm` files one import, and how that set decodes
 * into one section of FHIR resources plus the notes that say what each file
 * contributed.
 *
 * @packageDocumentation
 */
import { DicomHeader } from '@wildflowerhealthio/dicom'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  DocumentReferenceContext,
  type FhirResourceWithId,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type DecodedFileSet,
  FileSetNote,
  type DecodedRecord,
  type PickedFile,
  Section,
  SectionedList,
  DecodedResource,
} from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Effect, Either, Option, ParseResult, Schema } from 'effect'

import * as DicomDecodeDiagnostics from './dicom-decode-diagnostics.ts'
import { dicomCalendarDate, dicomInstantOrStartOfDay } from './fhir/dates.ts'
import type { IssuedIdentifier } from './fhir/issuer.ts'
import {
  orderedInstances,
  patientKeyOf,
  studyIdentifiersOf,
  studyInstanceUidOf,
  toFhirResources,
} from './fhir/to-fhir.ts'
import type { StudyIdentifiers, StudyInstance } from './fhir/to-fhir.ts'
import type { DicomSettings } from './settings.ts'
import { DicomIdentifierSystem } from './source-system.ts'

/** One record a study synthesizes. */
type StudyResource = Effect.Effect.Success<ReturnType<typeof toFhirResources>>[number]

/**
 * Each study record's file-set-scoped key, fixed and unique within one study: a study
 * synthesizes at most one record of each type.
 */
const STUDY_FILE_SET_SCOPED_KEYS = {
  Patient: 'patient',
  ServiceRequest: 'service-request',
  ImagingStudy: 'imaging-study',
} as const satisfies Record<StudyResource['resourceType'], string>

/** A study record as a row of its section, under its type's fixed file-set-scoped key. */
const studyRecordOf = (resource: StudyResource): DecodedRecord.Type => ({
  fileSetScopedKey: STUDY_FILE_SET_SCOPED_KEYS[resource.resourceType],
  resource,
  sourceUrl: Option.none(),
})

/** One file of a study, as the synthesis sees it: its header and its name. */
interface StudyFile extends StudyInstance {
  readonly fileName: string
}

/** The `Identifier.system` FHIR spells a URI-valued identifier in, an OID as `urn:oid:<oid>`. */
const URI_IDENTIFIER_SYSTEM = 'urn:ietf:rfc:3986'

const decodeIdentifier = Schema.decodeSync(IdentifierAndReference.IdentifierSchema)

/**
 * A DICOM instance's SOP Instance UID as a FHIR `Identifier`, in FHIR's OID
 * convention: what a `.dcm` file identifies itself as, and what an
 * `ImagingStudy` instance's `uid` names.
 */
const sopInstanceIdentifier = (sopInstanceUid: string): IdentifierAndReference.IdentifierType =>
  decodeIdentifier({ system: URI_IDENTIFIER_SYSTEM, value: `urn:oid:${sopInstanceUid}` })

const asParseError = (reason: string): ParseResult.ParseError =>
  new ParseResult.ParseError({
    issue: new ParseResult.Forbidden(Schema.Unknown.ast, undefined, reason),
  })

/** This file's parsed header, or the rejection `dicom-parser` gave for it. */
const headerOf = (
  file: PickedFile.NamedBytes
): Either.Either<DicomHeader.Type, ParseResult.ParseError> =>
  Either.mapLeft(DicomHeader.tryFromDicomFile(file.bytes), (error) => asParseError(error.reason))

/**
 * What two files must agree on to be the same import: the study, and the
 * patient it is filed under.
 *
 * @remarks
 * `StudyInstanceUID` alone would be enough for well-formed data, and is not
 * what this keys on. A `PatientID` the files disagree on means one of them is
 * mislabelled or anonymized differently, and merging them would file one
 * patient's images in another's record — so a differing patient splits the set
 * instead, and the reviewer sees two sets with the same UID rather than one
 * silently merged. Both sets key one `ImagingStudy`, its Study Instance UID
 * (accepted), and {@link sharedStudyNotesOf} says so on each. The patient is
 * the key the synthesis gives the `Patient` (Patient ID under its issuer, else
 * name and birth date), not the raw tag, so two spellings that key one
 * `Patient` stay one set.
 */
const studyKey = (header: DicomHeader.Type): string =>
  JSON.stringify([
    header.studyInstanceUid,
    Option.getOrNull(Option.map(patientKeyOf(header), ({ system, value }) => [system, value])),
  ])

/**
 * Which study a picked `.dcm` belongs to — the `groupBy` the DICOM importer
 * states.
 *
 * @param file - One picked `.dcm`
 * @returns The study's key, or the reason the file states none
 *
 * @remarks
 * Headers only, which is cheap enough to run over every picked file before any
 * synthesis. A file `dicom-parser` rejects is a `Left`: it states no
 * `StudyInstanceUID`, so there is no study to put it in, and folding it into a
 * neighbour's set would hide which file failed. The decode constructor turns
 * each `Left` into its own `unreadableFiles` row.
 */
const studyGroupKey = (file: PickedFile.Type): Either.Either<string, ParseResult.ParseError> =>
  Either.map(headerOf(file), studyKey)

/**
 * Build the section title of a study from its files, in study order:
 * `<Modalities> <StudyDescription> · <StudyDate>`, as the import plan titles
 * the study's `ImagingStudy`. Every modality its files state comes first, in
 * study order (`PT CT` for a PET/CT); the description and date are its
 * representative header's, the first file's, the date read as
 * `dicomCalendarDate` reads it and left out when it names no real day.
 * Modality is required of every header, so a study always names at least
 * that.
 */
const sectionTitle = (ordered: Arr.NonEmptyReadonlyArray<StudyFile>): string => {
  const { header } = Arr.headNonEmpty(ordered)
  const parts: string[] = Arr.dedupe(ordered.map((file) => file.header.modality))
  if (header.studyDescription !== undefined) parts.push(header.studyDescription)
  const prefix = parts.join(' ')
  return Option.match(dicomCalendarDate(header.studyDate), {
    onNone: () => prefix,
    onSome: (studyDate) => `${prefix} · ${studyDate}`,
  })
}

/** How one file reads in the notes: which series and instance of the study it is. */
const contributionNote = ({ fileName, header }: StudyFile): FileSetNote.Type =>
  FileSetNote.routine(
    `${fileName}: series ${header.seriesNumber ?? header.seriesInstanceUid}, instance ${header.instanceNumber ?? header.sopInstanceUid}.`
  )

/**
 * The notes for an issuer the study's keys could not use: one whose text
 * cannot be decoded, read as absent, and a stated universal issuer that names
 * no URI — its number is then keyed as one whose issuer the file does not
 * state, beside every other such number. Each needs the reviewer's
 * attention: a number keyed without its issuer may match another issuer's.
 */
const issuerNotes = (
  ordered: readonly StudyFile[],
  { patient, accessions }: StudyIdentifiers
): readonly FileSetNote.Type[] => [
  ...Arr.dedupe(ordered.flatMap(({ header }) => header.undecodableIssuers)).map((reason) =>
    FileSetNote.attentionNeeded(`${reason} The issuer is read as not stated.`)
  ),
  ...Arr.getSomes([
    Option.map(
      Option.flatMap(patient, ({ unresolvedIssuer }) => unresolvedIssuer),
      (issuer) =>
        FileSetNote.attentionNeeded(
          `IssuerOfPatientIDQualifiersSequence states ${issuer} — the PatientID is keyed as one whose issuer is not stated.`
        )
    ),
    Option.map(
      Option.flatMap(Arr.head(accessions), ({ unresolvedIssuer }) => unresolvedIssuer),
      (issuer) =>
        FileSetNote.attentionNeeded(
          `IssuerOfAccessionNumberSequence states ${issuer} — the AccessionNumber is keyed as one whose issuer is not stated.`
        )
    ),
  ]),
]

/** An accession as a note names it: the number, and the issuer's system when the file states one. */
const accessionDisplay = ({ key }: IssuedIdentifier): string =>
  key.system === DicomIdentifierSystem.AccessionNumber ? key.value : `${key.value} (${key.system})`

/**
 * The notes a study's headers earn, beyond the resources they synthesize.
 *
 * @param ordered - The study's files in study order ({@link orderedInstances})
 */
const studyNotes = (ordered: readonly StudyFile[]): readonly FileSetNote.Type[] => {
  const identifiers = studyIdentifiersOf(ordered)
  const notes: FileSetNote.Type[] = [...issuerNotes(ordered, identifiers)]
  const { accessions } = identifiers
  if (accessions.length === 0) {
    notes.push(FileSetNote.routine('No AccessionNumber — no ServiceRequest will be created.'))
  } else if (accessions.length > 1) {
    notes.push(
      FileSetNote.attentionNeeded(
        `Files disagree on AccessionNumber (${accessions.map(accessionDisplay).join(', ')}) — the ServiceRequest uses ${accessionDisplay(accessions[0])}.`
      )
    )
  }
  if (ordered.every(({ header }) => header.studyDescription === undefined)) {
    notes.push(
      FileSetNote.attentionNeeded(
        'No StudyDescription — the study is named by its modality and date alone.'
      )
    )
  }
  // A one-file study's contribution is its whole section; only a study spread
  // across files needs each file's place in it spelled out.
  if (ordered.length > 1) {
    for (const instance of ordered) notes.push(contributionNote(instance))
  }
  return notes
}

/** A `Reference` naming one resource, built through the resource schema's own value. */
const referenceValue = (reference: string): typeof IdentifierAndReference.ReferenceSchema.Type => ({
  ...IdentifierAndReference.emptyReference,
  reference,
})

/** The reference to the study's `Patient` under its provisional id, when the decode produced one. */
const patientReferenceOf = (
  studyResources: SectionedList.Type<FhirResourceWithId>
): Option.Option<typeof IdentifierAndReference.ReferenceSchema.Type> =>
  Arr.findFirst(
    SectionedList.rows(studyResources),
    (resource) => resource.resourceType === 'Patient'
  ).pipe(Option.map((patient) => referenceValue(`Patient/${patient.id}`)))

/**
 * The reference to the study's `ImagingStudy` under its provisional id, when
 * the decode produced one, displayed as the title of the study's section
 * ({@link sectionTitle}): `CT Chest · 2024-03-02`.
 */
const studyReferenceOf = (
  studyResources: SectionedList.Type<FhirResourceWithId>
): Option.Option<typeof IdentifierAndReference.ReferenceSchema.Type> =>
  Arr.findFirst(studyResources.sections, ({ title, rows }) =>
    Arr.findFirst(rows, (resource) => resource.resourceType === 'ImagingStudy').pipe(
      Option.map((study) => ({
        ...referenceValue(`ImagingStudy/${study.id}`),
        display: title,
      }))
    )
  )

const emptyContext = Schema.decodeSync(DocumentReferenceContext.Schema)({})

/**
 * Link a study's source file to the study's own import: file it under the
 * `Patient` the decode synthesized, and relate it to the `ImagingStudy` it was
 * read into.
 *
 * @param sourceFile - The source file as `PickedFile.FromDocumentReference` minted it
 * @param studyResources - The resource of every record of the study, under
 *   its provisional id, in the study's sections
 * @returns The source file to write and list, with the same id it was minted under
 *
 * @remarks
 * `subject` is the epic's deliberate departure from the HAR/PDF source file
 * convention — a DICOM file is a clinical document and belongs in
 * `Patient/$everything`. `context.related` is what separates two studies of one
 * patient, whose `subject` is the same `Patient`; its `display` is what the
 * server's source-file list names the study by.
 *
 * Read off the decode's *own* resources rather than re-derived from the
 * headers, so a source file names exactly the resources this decode is about to
 * write — the two cannot drift. Nothing here touches the source file's `id`: the
 * row listed for review and the reference every resource's `meta.source` names
 * are both read back off this result.
 */
// SKETCH (source files).
// `linkToPatientAndStudy` goes, and so do `addGridfsFileIds`,
// `sourceFileIdsByIdentity` and `identityKeyOf` in `dicom-importer.ts`: what
// they did after the decode, `decodeStudy` does while it writes the study.
//
// It writes one source file for each picked file of the study, a decoded
// record in the study's section whose resource is:
//
//   DocumentReference
//     type              DICOM's own coding (DICOM_SYSTEM, DICOM_SOURCE_FILE_CODE)
//     category          `SourceFile.category`
//     masterIdentifier  the SOP Instance UID (`sopInstanceIdentifier`), as today
//     identifier        the SOP Instance UID (its key), then
//                       `SourceFile.contentHashIdentifierOf`
//     subject           the study's Patient, named as the ImagingStudy names it
//     context.related   the ImagingStudy, displayed by the section title, and
//                       the ServiceRequest when the study has one
//     author            the Device of this file's equipment tags (#2222)
//     custodian         the Organization of its InstitutionName (#2222)
//     date              the file's own content date and time, when stated
//     description       "DICOM image: CT Chest, series 2, instance 14"
//     content           `SourceFile.contentOf(pickedFile, 'application/dicom')`
//
// Two picked files with one SOP Instance UID are then one record, joined as
// any two records with one key are, the newest file set's taken.
//
// `gridfsFileId` is kept (see `dicom-importer.ts`). `decodeStudy` writes it
// on each `ImagingStudy` instance as it builds that instance and that
// instance's source file from the same header:
//
//   const gridfsFileIdOf: (sourceFile: DocumentReference) => string
//   // `SourceFile.idWhenAddedOf(sourceFile)`; a DICOM source file is always
//   // keyed, so there is always one, and `SourceFileNotFound` has no case
//
// `meta`: DICOM's own choice, written here. The Patient, the ServiceRequest,
// the ImagingStudy, the Device and the Organization are read from every file
// of the study, so each names the source file with the smallest SOP Instance
// UID (`MetaSource.stamp` with `MetaSource.referenceTo`). A record naming
// every file it was read from is #2230.
const linkToPatientAndStudy = (
  sourceFile: PickedFile.SourceFile,
  studyResources: SectionedList.Type<FhirResourceWithId>
): PickedFile.SourceFile => {
  const patientReference = patientReferenceOf(studyResources)
  const studyReference = studyReferenceOf(studyResources)
  return {
    ...sourceFile,
    subject: Option.getOrElse(patientReference, () => sourceFile.subject),
    context: Option.match(studyReference, {
      onNone: () => sourceFile.context,
      onSome: (reference) => ({
        ...(sourceFile.context ?? emptyContext),
        related: [reference],
      }),
    }),
  }
}

/**
 * Decode one study's picked files into a section of labeled FHIR resources,
 * each written detached, keyed by the identifiers its files carry.
 *
 * @param pickedFiles - Every picked `.dcm` of one study, in the order they were
 *   picked
 * @param settings - The import's settings; its `timeZone` is what
 *   `ImagingStudy.started` and the `asOfTimes` are resolved against
 * @returns One section when the study carries a patient, plus notes for what
 *   could not be extracted and what each file contributed, the answers to the
 *   DICOM questions (`dicom-decode-diagnostics.ts`), asked of the study's headers
 *   and `settings` whether or not it carries a patient, and each picked file identified as
 *   its SOP Instance UID ({@link sopInstanceIdentifier}); fails with a
 *   `ParseError` when a header does not parse or when a synthesized resource
 *   does not satisfy its schema
 *
 * @remarks
 * Each picked file's header is parsed here, having already been parsed once in
 * `groupBy` for the study key. A header that parsed there parses again; a
 * `Left` here is a `ParseError` for the whole set, which the decode constructor
 * keeps as one `unreadableFileSets` entry, every picked file of the set with it.
 *
 * The file-set-scoped keys are fixed — `patient`, `service-request`,
 * `imaging-study` — and are unique only *within* one study; Place prefixes them
 * by the set's first picked file.
 */
const decodeStudy = <P extends PickedFile.Type>(
  pickedFiles: Arr.NonEmptyReadonlyArray<P>,
  settings: DicomSettings
): Effect.Effect<DecodedFileSet.Type<P>, ParseResult.ParseError> =>
  Effect.gen(function* () {
    const pickedFilesWithHeaders = yield* Effect.forEach(pickedFiles, (pickedFile) =>
      Effect.map(headerOf(pickedFile), (header) => ({ pickedFile, header }))
    )
    const files: readonly StudyFile[] = pickedFilesWithHeaders.map(({ pickedFile, header }) => ({
      fileName: pickedFile.fileName,
      header,
    }))
    const identifiedPickedFiles = Arr.map(pickedFilesWithHeaders, ({ pickedFile, header }) => ({
      pickedFile,
      identifiedAs: Option.some(sopInstanceIdentifier(header.sopInstanceUid)),
    }))
    const asOfTimes = Arr.filterMap(files, ({ header: { studyDate, studyTime } }) =>
      dicomInstantOrStartOfDay(studyDate, studyTime, settings.timeZone)
    )
    const ordered = orderedInstances(files)
    const answeredDecodeDiagnosticQuestions = DicomDecodeDiagnostics.questions.map((question) =>
      DecodeDiagnosticQuestion.ask(question, { files: ordered, settings })
    )
    if (!Arr.isNonEmptyReadonlyArray(ordered)) {
      return {
        pickedFiles: identifiedPickedFiles,
        sectionedList: SectionedList.empty(),
        notes: [],
        asOfTimes,
        answeredDecodeDiagnosticQuestions,
      }
    }
    const head = Arr.headNonEmpty(ordered)

    if (Option.isNone(patientKeyOf(head.header))) {
      return {
        pickedFiles: identifiedPickedFiles,
        sectionedList: SectionedList.empty(),
        notes: [
          FileSetNote.attentionNeeded(
            'No patient identity in the DICOM header (no PatientID or PatientName).'
          ),
        ],
        asOfTimes,
        answeredDecodeDiagnosticQuestions,
      }
    }

    const notes = studyNotes(ordered)
    // Already in study order, so the synthesis's own sort is one linear pass.
    const resources = yield* toFhirResources(ordered, settings)
    const sectionedList = SectionedList.make(
      resources.length > 0
        ? [Section.make(sectionTitle(ordered), resources.map(studyRecordOf))]
        : []
    )

    return {
      pickedFiles: identifiedPickedFiles,
      sectionedList,
      notes,
      asOfTimes,
      answeredDecodeDiagnosticQuestions,
    }
  })

/**
 * The note each set earns when another set of its batch states its Study
 * Instance UID, `studyInstanceUid`: under a different patient key, which is
 * a different person or the same Patient ID under an issuer spelled
 * differently. It names the UID, so two such collisions in one pick are two
 * notes.
 */
const sharedStudyNote = (studyInstanceUid: string): FileSetNote.Type =>
  FileSetNote.actionRequired(
    `These file sets state the same StudyInstanceUID, ${studyInstanceUid}, under different PatientIDs or issuers — they are read apart but key one ImagingStudy, so the one with the latest study date and time (file modified time, if it states no date), or the last picked when they are equal, replaces the others' series and patient. Import only one of them.`
  )

/** The Study Instance UIDs a file set's `ImagingStudy` records are keyed by: one per study, so at most one. */
const studyInstanceUidsOf = (resources: readonly FhirResourceWithoutId[]): readonly string[] =>
  Arr.filterMap(resources, (resource) =>
    resource.resourceType === 'ImagingStudy'
      ? Option.flatMap(DecodedResource.keyOf(resource), studyInstanceUidOf)
      : Option.none()
  )

/**
 * A {@link sharedStudyNote} for each `ImagingStudy` of `fileSet` that one of
 * `otherFileSets` keys too, each file set given by its resources: DICOM's
 * `notesAcrossFileSets`.
 *
 * @remarks
 * Files stating one Study Instance UID under two patient keys — two people,
 * or one Patient ID whose issuer the files spell differently — decode as two
 * sets ({@link studyKey}), and both key one `ImagingStudy` by that UID: the import
 * files them as one study (accepted). No decode of one set sees the other, so
 * the note is made from the file sets together rather than in {@link decodeStudy}.
 */
const sharedStudyNotesOf = (
  fileSet: readonly FhirResourceWithoutId[],
  otherFileSets: readonly (readonly FhirResourceWithoutId[])[]
): readonly FileSetNote.Type[] => {
  const otherStudyUids = new Set(otherFileSets.flatMap(studyInstanceUidsOf))
  return studyInstanceUidsOf(fileSet)
    .filter((uid) => otherStudyUids.has(uid))
    .map(sharedStudyNote)
}

export {
  decodeStudy,
  linkToPatientAndStudy,
  sectionTitle,
  sharedStudyNote,
  sharedStudyNotesOf,
  sopInstanceIdentifier,
  studyGroupKey,
  studyKey,
}
export type { StudyFile }
