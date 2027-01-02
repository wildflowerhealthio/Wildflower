import type { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * One file set as its format decoded it: the picked files read together, and
 * the records read out of them, before Place readies them for the
 * server.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  LogicalReference,
  ResourceReferences,
  type FhirResourceWithoutId,
  identifiersOf,
  withPatientReferenceTyped,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Effect, Either, Option, type ParseResult, pipe } from 'effect'

import type * as DecodedRecord from './decoded-record.ts'
import * as DecodedResource from './decoded-resource.ts'
import type * as FileSetNote from './file-set-note.ts'
import * as ImpliedRecord from './implied-record.ts'
import type * as PickedFile from './picked-file.ts'
import * as ProvisionalId from './provisional-id.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

// SKETCH (source files).
// The whole model. The other SKETCH notes each draw one part of it.
//
// A source file is the `DocumentReference` that stores one picked file's
// bytes. Each format's decode writes its own, as decoded records of the file
// set, and from there on they are records like any other: nothing after the
// decode knows a source file from a prescription. No step runs over a
// format's records after its decode: no minting, no hooks, no stamp.
//
// What each format's decode writes, itself:
// - its source files: how many, what identifies each, whom each is filed
//   under, and what each links to (DICOM: the study, the scanner, the
//   institution; LifeLabs: the reports, the lab, the collections);
// - `meta` on its records: which carry a `meta.source`, which source file
//   each names, and anything else the format wants there;
// - any field that holds a source file's id as text (DICOM's `gridfsFileId`).
//
// What the formats share is in importer-fundamentals, called by a decode and
// never run over one:
//   SourceFile   how a picked file's bytes sit in a `DocumentReference`, and
//                the one category stored files are listed by (`source-file.ts`)
//   MetaSource   the `meta.source` that names a source file of the set
//
// So `Type.sectionedList` holds the set's source files among its records, in
// whichever section the format puts them, and `Type.pickedFiles` holds the
// picked files themselves. `PickedFileIdentity` and `unidentified` go:
//
//   interface Type {
//     readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash>
//     readonly sectionedList: SectionedList.Type<DecodedRecord.Type>
//     // notes, asOfTimes, answeredDecodeDiagnosticQuestions: as today
//   }
//
// A decode chooses how many source files there are: one for each picked file
// ordinarily, one for each patient a file names if the format says so.
//
// What makes two picked files one stored file is said with identifiers, as
// for any record, and each format chooses them:
// - the id the file states of itself, where it has one (DICOM: the SOP
//   Instance UID), which is the record's key, so two files stating it join
//   and importing it again updates the one document;
// - the hash of its bytes (`SourceFile.contentHashIdentifierOf`), as an
//   identifier that matching reads. It is the key of a file that states no
//   id of its own and is stored once (a HAR), and part of the key of one
//   stored once for each patient (a LifeLabs PDF).
// The file's name is the attachment's `title` and no identifier: two
// different files are both called `results.pdf`.
//
// Matching a stored file by what it points at (its patient, its study or
// reports) is not drawn. It would be matching rules for `DocumentReference`
// in fhir-r4, and needs nothing here to change.
//
// A source file's id is derived from its key, as any record's is, so it is
// no longer the hash of bytes and name. A file stored before this is not
// found by id when imported again; it is stored once more.
/**
 * One picked file of a set, beside what its own content identifies it as.
 *
 * @remarks
 * `identifiedAs` is a FHIR `Identifier` the decode read out of the file, for a
 * format whose files name themselves (a DICOM file's SOP Instance UID), and
 * `None` for one whose files do not. Place writes it onto the
 * file's source file as `DocumentReference.masterIdentifier`, which is how a
 * record names the source file it was read from without the decode knowing
 * that source file (`FileImporter`'s `linkToSourceFiles`).
 */
interface PickedFileIdentity<P extends PickedFile.Type = PickedFile.Type> {
  readonly pickedFile: P
  readonly identifiedAs: Option.Option<IdentifierAndReference.IdentifierType>
}

/**
 * One file set's decode, exactly as a format's `decodeFileSet` returns it: its
 * picked files, in the order they were picked, each with what it identifies
 * itself as, its records in sections, each under its file-set-scoped key, its
 * notes, the times it is as of, and its answered questions.
 *
 * @remarks
 * A decoder builds one section per report, study or response URL: LifeLabs
 * one per report, DICOM one per study, the HAR importer one per response URL.
 * Each decoder writes or detaches its records itself, so a section carries no
 * source base URL or system: everything Place needs to place a
 * record is on the record. A set's source files are minted by Place, never decoded.
 *
 * @typeParam P - The picked files the decode was given, held as they were
 *   given, so a `PickedFile.WithContentHash` keeps its hash through the decode.
 */
interface Type<P extends PickedFile.Type = PickedFile.Type> {
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFileIdentity<P>>
  readonly sectionedList: SectionedList.Type<DecodedRecord.Type>
  readonly notes: readonly FileSetNote.Type[]
  /**
   * Every time the files state that part of what they hold is as of, in any
   * order: when each response of a HAR began, each LifeLabs report's
   * "Reported on", each DICOM file's study date and time. Empty when they
   * state none.
   */
  readonly asOfTimes: readonly DateTime.Utc[]
  /**
   * What the decode's diagnostic questions answered about this file set:
   * its format's own, as its `decodeFileSet` gives them, then the content
   * questions, which `DecodeFunction.make` answers and appends.
   */
  readonly answeredDecodeDiagnosticQuestions: readonly DecodeDiagnosticQuestion.Answered[]
}

/**
 * The time `fileSet` as a whole is as of: the latest of its `asOfTimes`, else
 * the latest modified time of its picked files; `None` when it has neither.
 *
 * @remarks
 * One time for the set, however many its files state, so an old part of it
 * counts as being as new as its newest part. A modified time dates the copy
 * of the file, not what it holds, so it counts only when the files state none.
 */
const asOf = ({ asOfTimes, pickedFiles }: Type): Option.Option<DateTime.Utc> =>
  Arr.match(
    Arr.isNonEmptyReadonlyArray(asOfTimes)
      ? asOfTimes
      : Arr.filterMap(pickedFiles, ({ pickedFile }) => pickedFile.lastModified),
    {
      onEmpty: () => Option.none(),
      onNonEmpty: (times) => Option.some(Arr.max(times, DateTime.Order)),
    }
  )

/** `pickedFile`, identifying as nothing: a picked file of a format whose files do not name themselves. */
const unidentified = <P extends PickedFile.Type>(pickedFile: P): PickedFileIdentity<P> => ({
  pickedFile,
  identifiedAs: Option.none(),
})

/**
 * One record of a set with its provisional id, decided before anything is
 * chosen for it: a decoded record's file-set-scoped key, resource and source URL
 * (`DecodedRecord.Type` says what each is), or those of an implied record,
 * which no decoder read and Place built because the set's references call
 * for it (`isImplied`).
 */
interface RecordWithProvisionalId {
  readonly fileSetScopedKey: string
  readonly resource: FhirResourceWithoutId
  readonly sourceUrl: Option.Option<URL>
  readonly provisionalId: ProvisionalId.Type
  readonly isImplied: boolean
}

/**
 * The logical references that name a record of a set, by
 * `LogicalReference.key`, from the set's `resources`: one for each qualified
 * identifier of each keyed record (`DecodedResource.keyIdentifierOf`), its
 * key and every other; none for a keyless record, which no identifier names.
 *
 * @remarks
 * A FHIR conditional reference matches a record by any of its identifiers,
 * so a reference names a record of the set whichever of them it carries. An
 * identifier two records of the set share calls for no implied record either:
 * the set holds what it names, twice. The content question of the
 * references that name no record of the files reads the same rule.
 */
const heldLogicalReferencesOf = (
  resources: readonly FhirResourceWithoutId[]
): ReadonlySet<LogicalReference.Key> =>
  new Set(
    resources
      .filter((resource) => Option.isSome(DecodedResource.keyIdentifierOf(resource)))
      .flatMap((resource) =>
        identifiersOf(resource)
          .filter(IdentifierAndReference.isQualifiedIdentifier)
          .map((identifier) =>
            LogicalReference.key(LogicalReference.make(resource.resourceType, identifier))
          )
      )
  )

/** The title of the section a set's implied records are reviewed in, the last of its sections. */
const IMPLIED_SECTION_TITLE = 'Implied records'

/**
 * Provisional ids: each decoded record beside its provisional id (`ProvisionalId.make`), a keyed
 * record's id derived from its key and a keyless one's minted, in record
 * order, none implied. A record that names its patient by an identifier
 * with no `type` is held naming a Patient by it (`withPatientReferenceTyped`).
 *
 * @remarks
 * As a FHIR server processing a transaction bundle first decides the id
 * every entry is stored under, before it rewrites any reference between them.
 */
const assignProvisionalIds = (
  sectionedList: SectionedList.Type<DecodedRecord.Type>,
  mintId: () => string
): SectionedList.Type<RecordWithProvisionalId> =>
  SectionedList.map(
    sectionedList,
    ({ fileSetScopedKey, resource, sourceUrl }): RecordWithProvisionalId => ({
      fileSetScopedKey,
      resource: withPatientReferenceTyped(resource),
      sourceUrl,
      provisionalId: ProvisionalId.make(resource, mintId),
      isImplied: false,
    })
  )

/**
 * A logical reference of a set to a record no record of the set is, beside
 * what the reference says of it, its `display`, and the file-set-scoped key of the
 * record holding it.
 */
interface ImplyingReference {
  readonly logicalReference: LogicalReference.Type
  readonly display: string
  readonly referencingFileSetScopedKey: string
}

/**
 * Every reference of `recordsWithProvisionalIds`, at any depth, in record order, that
 * names a record the set does not hold: a logical reference
 * (`LogicalReference.tryFromReference`) with a `display` that no record of the
 * set holds by any identifier (`heldLogicalReferences`, {@link heldLogicalReferencesOf}).
 */
const implyingReferencesOf = (
  recordsWithProvisionalIds: readonly RecordWithProvisionalId[],
  heldLogicalReferences: ReadonlySet<LogicalReference.Key>
): readonly ImplyingReference[] =>
  pipe(
    recordsWithProvisionalIds,
    Arr.flatMap(({ fileSetScopedKey, resource }) =>
      Arr.filterMap(ResourceReferences.collect(resource), ({ reference }) =>
        Option.all({
          logicalReference: LogicalReference.tryFromReference(reference),
          display: Option.fromNullable(reference.display),
          referencingFileSetScopedKey: Option.some(fileSetScopedKey),
        })
      )
    ),
    Arr.filter(
      ({ logicalReference }) => !heldLogicalReferences.has(LogicalReference.key(logicalReference))
    )
  )

/**
 * Implied records: the section of the implied records the references of
 * `decodedWithIds` call for, `None` when they call for none. Each record is one a logical reference
 * names and no record of the set holds ({@link implyingReferencesOf}), built for
 * its type by `ImpliedRecord.tryFromLogicalReference`, keyed by the
 * reference's identifier and named by its display, under a file-set-scoped key read off
 * the record holding it (`ImpliedRecord.fileSetScopedKeyOf`), and marked implied. Its provisional id is
 * the reference's own (`ProvisionalId.derived`): an implied record is keyed by
 * the identifier of the reference that calls for it. One record covers every
 * reference to one target: the first to name it, in record order, is the one
 * it is built from.
 *
 * @remarks
 * A reference names a record the import never saw: a Rexall prescriber
 * carebook names as `Practitioner/<id>` and never serves, or a provider a
 * source knows only by a printed name it keys in its own name system. Once
 * the set holds the record, every reference to it resolves to it, and the
 * review shows it as a row of its own. A reference with no `display`, a
 * literal one, an untyped identifier anywhere but a record's field for its
 * patient, a type `fhir-r4` does not model, and a type whose record needs
 * more than a reference says
 * (`ImpliedRecord.tryFromLogicalReference`) call for none, so it is left as
 * the source wrote it.
 *
 * @returns The section, or the `ParseError` an implied record's schema
 *   rejects it with
 */
const impliedSectionOf = (
  decodedWithIds: readonly RecordWithProvisionalId[]
): Either.Either<Option.Option<Section.Type<RecordWithProvisionalId>>, ParseResult.ParseError> =>
  pipe(
    implyingReferencesOf(
      decodedWithIds,
      heldLogicalReferencesOf(decodedWithIds.map(({ resource }) => resource))
    ),
    Arr.dedupeWith((left, right) =>
      LogicalReference.equivalence(left.logicalReference, right.logicalReference)
    ),
    Arr.filterMap(({ logicalReference, display, referencingFileSetScopedKey }) =>
      Option.map(
        ImpliedRecord.tryFromLogicalReference(logicalReference, display),
        Either.map((resource): RecordWithProvisionalId => ({
          fileSetScopedKey: ImpliedRecord.fileSetScopedKeyOf(
            referencingFileSetScopedKey,
            logicalReference
          ),
          resource,
          sourceUrl: Option.none(),
          provisionalId: ProvisionalId.derived(
            resource.resourceType,
            logicalReference.identifier[0]
          ),
          isImplied: true,
        }))
      )
    ),
    Either.all,
    Either.map((implied) =>
      Option.map(Option.liftPredicate(implied, Arr.isNonEmptyReadonlyArray), (nonEmptyImplied) =>
        Section.make(IMPLIED_SECTION_TITLE, nonEmptyImplied)
      )
    )
  )

/**
 * Every record of a set as Place holds it before anything is chosen for
 * it: each decoded record beside its provisional id, then the records the set's
 * references call for.
 *
 * @param sectionedList - The set's records, as its format decoded them
 * @param mintId - Mints the id of a keyless record; random outside tests
 * @returns The records with their provisional ids, or the `ParseError` an implied record's
 *   schema rejects it with
 *
 * @remarks
 * Two steps: give every record its provisional id ({@link assignProvisionalIds}); and add the
 * records the set's references name and no record of the set is, in a
 * section of their own, last ({@link impliedSectionOf}). No reference is
 * resolved: where one lands is the import plan's to decide. The import plan's
 * file sets (`importer-core`'s `fileSetsOf`) read a set's records through it.
 */
const recordsWithProvisionalIdsOf = (
  sectionedList: SectionedList.Type<DecodedRecord.Type>,
  mintId: () => string
): Effect.Effect<SectionedList.Type<RecordWithProvisionalId>, ParseResult.ParseError> =>
  Effect.gen(function* () {
    const decodedWithIds = assignProvisionalIds(sectionedList, mintId)
    const impliedWithIds = yield* impliedSectionOf(SectionedList.rows(decodedWithIds))
    return Option.match(impliedWithIds, {
      onNone: () => decodedWithIds,
      onSome: (section) => SectionedList.append(decodedWithIds, section),
    })
  })

export { asOf, heldLogicalReferencesOf, recordsWithProvisionalIdsOf, unidentified }
export type { PickedFileIdentity, RecordWithProvisionalId, Type }
