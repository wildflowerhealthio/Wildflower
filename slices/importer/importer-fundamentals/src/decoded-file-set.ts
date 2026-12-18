/**
 * One file set as its format decoded it: the picked files read together, and
 * the records read out of them, before Place readies them for the
 * server.
 *
 * @packageDocumentation
 */
import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Either, Option, type ParseResult, pipe } from 'effect'

import type * as DecodedRecord from './decoded-record.ts'
import type * as FileSetNote from './file-set-note.ts'
import * as ImpliedRecord from './implied-record.ts'
import * as LiteralReferenceMap from './literal-reference-map.ts'
import type * as PickedFile from './picked-file.ts'
import * as ProvisionalId from './provisional-id.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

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
 * itself as, its records in sections, each under its file-set-scoped key, and its notes.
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
}

/** `pickedFile`, identifying as nothing: a picked file of a format whose files do not name themselves. */
const unidentified = <P extends PickedFile.Type>(pickedFile: P): PickedFileIdentity<P> => ({
  pickedFile,
  identifiedAs: Option.none(),
})

/**
 * The entries a record with its provisional id gives its set's literal reference map: one for each
 * qualified identifier of a keyed record, its key and every other, each
 * resolving to the record's provisional literal (`<Type>/<provisional id>`);
 * none for a keyless record, which no identifier names.
 *
 * @remarks
 * A FHIR conditional reference matches a record by any of its identifiers,
 * so a reference resolves whichever of them it names. The same identifier
 * listed twice gives the same entry twice, which `LiteralReferenceMap.of` holds as
 * one; an identifier two records share is the clash it holds as ambiguous.
 *
 * @param provisionalId - The provisional id of `resource`
 * @param resource - The detached record `provisionalId` was made from
 */
const literalReferenceEntriesOf = (
  provisionalId: ProvisionalId.Type,
  resource: DetachedResource.Type
): readonly LiteralReferenceMap.Entry[] =>
  ProvisionalId.match(provisionalId, {
    Derived: (derived) =>
      DetachedResource.hasIdentifier(resource)
        ? resource.identifier
            .filter(IdentifierAndReference.isQualifiedIdentifier)
            .map((identifier) => ({
              logicalReference: LogicalReference.make(resource.resourceType, identifier),
              literalReference: ProvisionalId.literalReference(resource.resourceType, derived),
            }))
        : [],
    Minted: () => [],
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
  readonly resource: DetachedResource.Type
  readonly sourceUrl: Option.Option<URL>
  readonly provisionalId: ProvisionalId.Type
  readonly isImplied: boolean
}

/**
 * The source URL entry a record with its provisional id gives its set's literal reference map: one
 * for a keyless record a source served at a URL (`DecodedRecord.sourceUrl`),
 * resolving to its provisional literal; none for a keyed record, which its
 * identifiers name, or one with no source URL.
 */
const sourceUrlEntryOf = ({
  resource,
  sourceUrl,
  provisionalId,
}: RecordWithProvisionalId): Option.Option<LiteralReferenceMap.SourceUrlEntry> =>
  ProvisionalId.match(provisionalId, {
    Derived: () => Option.none(),
    Minted: (minted) =>
      Option.map(sourceUrl, (url) => ({
        sourceUrl: url,
        literalReference: ProvisionalId.literalReference(resource.resourceType, minted),
      })),
  })

/**
 * The literal reference map of a set's records with their provisional ids: each record's entries by
 * identifier ({@link literalReferenceEntriesOf}) and by source URL
 * ({@link sourceUrlEntryOf}). It says which records a reference names no
 * record of the set for ({@link implyingReferencesOf}), and which Patient a
 * dispense's prescriptions name ({@link fileDispenses}).
 */
const literalReferenceMapOf = (
  recordsWithProvisionalIds: readonly RecordWithProvisionalId[]
): LiteralReferenceMap.Type =>
  LiteralReferenceMap.of(
    recordsWithProvisionalIds.flatMap(({ resource, provisionalId }) =>
      literalReferenceEntriesOf(provisionalId, resource)
    ),
    Arr.filterMap(recordsWithProvisionalIds, sourceUrlEntryOf)
  )

/** The title of the section a set's implied records are reviewed in, the last of its sections. */
const IMPLIED_SECTION_TITLE = 'Implied records'

/**
 * Provisional ids: each decoded record beside its provisional id (`ProvisionalId.make`), a keyed
 * record's id derived from its key and a keyless one's minted, in record
 * order, none implied.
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
      resource,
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
 * set holds by any identifier (`LiteralReferenceMap.holds` of `heldLiteralReferenceMap`).
 */
const implyingReferencesOf = (
  recordsWithProvisionalIds: readonly RecordWithProvisionalId[],
  heldLiteralReferenceMap: LiteralReferenceMap.Type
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
      ({ logicalReference }) =>
        !LiteralReferenceMap.holds(heldLiteralReferenceMap, logicalReference)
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
 * literal one, an untyped identifier, a type `fhir-r4` does not model, and a
 * type whose record needs more than a reference says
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
    implyingReferencesOf(decodedWithIds, literalReferenceMapOf(decodedWithIds)),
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
 * The literal reference of the Patient of the set `reference` names, by the
 * literal reference map in force: `None` for no reference, one to another type, or
 * one that does not resolve in the set.
 */
const patientReferenceIfInSet = (
  reference: ReferenceType | null
): Effect.Effect<Option.Option<string>, never, LiteralReferenceMap.InForce> =>
  Effect.map(LiteralReferenceMap.InForce, (literalReferenceMap) =>
    pipe(
      Option.fromNullable(reference),
      Option.filter(({ type }) => type === 'Patient'),
      Option.flatMap((patient) =>
        LiteralReferenceMap.literalReferenceIfResolved(literalReferenceMap, patient)
      )
    )
  )

/** A prescription's `subject`, as it spells it, beside the literal reference of the Patient of the set it names. */
interface PrescriptionSubject {
  readonly subject: ReferenceType
  readonly patient: string
}

/**
 * For each keyed `MedicationRequest` of a set, by the literal reference it is
 * written under, the `subject` of each record of it that names a Patient of
 * the set ({@link patientReferenceIfInSet}): empty for a request no record
 * of which does.
 *
 * @remarks
 * Only a keyed request is one a reference resolves to; a keyless one's
 * minted reference never is. A request has several records when the set holds
 * it more than once under one key.
 */
type PrescriptionSubjects = ReadonlyMap<string, readonly PrescriptionSubject[]>

/** The {@link PrescriptionSubjects} of a set's records with their provisional ids. */
const prescriptionSubjectsOf = (
  recordsWithProvisionalIds: readonly RecordWithProvisionalId[]
): Effect.Effect<PrescriptionSubjects, never, LiteralReferenceMap.InForce> =>
  Effect.reduce(
    recordsWithProvisionalIds,
    new Map<string, readonly PrescriptionSubject[]>(),
    (prescriptionSubjects, { resource, provisionalId }) => {
      if (resource.resourceType !== 'MedicationRequest' || provisionalId._tag !== 'Derived') {
        return Effect.succeed(prescriptionSubjects)
      }
      const literalReference = ProvisionalId.literalReference(resource.resourceType, provisionalId)
      const { subject } = resource
      return Effect.map(patientReferenceIfInSet(subject), (patient) =>
        prescriptionSubjects.set(literalReference, [
          ...(prescriptionSubjects.get(literalReference) ?? []),
          ...Option.toArray(Option.map(patient, (literal) => ({ subject, patient: literal }))),
        ])
      )
    }
  )

/**
 * The `subject` the prescriptions a dispense names agree it is for: `None`
 * unless every `authorizingPrescription` that resolves to a
 * `MedicationRequest` of the set has a record naming a Patient of the set, at
 * least one does, and every record that names one names the same Patient.
 *
 * @returns The first such `subject`, as its prescription spells it
 */
const prescriptionSubjectIfAgreed = (
  prescriptionSubjects: PrescriptionSubjects,
  authorizingPrescriptions: readonly ReferenceType[]
): Effect.Effect<Option.Option<ReferenceType>, never, LiteralReferenceMap.InForce> =>
  Effect.map(LiteralReferenceMap.InForce, (literalReferenceMap) =>
    pipe(
      authorizingPrescriptions,
      Arr.filterMap((prescription) =>
        Option.flatMapNullable(
          LiteralReferenceMap.literalReferenceIfResolved(literalReferenceMap, prescription),
          (literalReference) => prescriptionSubjects.get(literalReference)
        )
      ),
      Option.liftPredicate(Arr.every(Arr.isNonEmptyReadonlyArray)),
      Option.map(Arr.flatten),
      Option.flatMap(
        Arr.match({
          onEmpty: Option.none,
          onNonEmpty: ([first, ...rest]) =>
            Arr.every(rest, ({ patient }) => patient === first.patient)
              ? Option.some(first.subject)
              : Option.none(),
        })
      )
    )
  )

/**
 * A detached record, a `MedicationDispense` with no `subject` filed on the
 * person its prescriptions agree it is for
 * ({@link prescriptionSubjectIfAgreed}), and any other record as it is.
 *
 * @remarks
 * A source may know who a prescription is for but not who one of its fills
 * was for (Shoppers' history feed names only the account, so its fills name
 * no one). Any `subject` a dispense has is the source's own statement of who
 * received the fill, so it is kept.
 */
const takeSubjectFromPrescription =
  (prescriptionSubjects: PrescriptionSubjects) =>
  (
    record: DetachedResource.Type
  ): Effect.Effect<DetachedResource.Type, never, LiteralReferenceMap.InForce> =>
    record.resourceType === 'MedicationDispense' && record.subject === null
      ? Effect.map(
          prescriptionSubjectIfAgreed(prescriptionSubjects, record.authorizingPrescription),
          Option.match({ onNone: () => record, onSome: (subject) => ({ ...record, subject }) })
        )
      : Effect.succeed(record)

/**
 * File each `MedicationDispense` of `allWithIds` with no `subject` on the person
 * its prescriptions agree it is for ({@link takeSubjectFromPrescription}),
 * by the literal reference map in force.
 */
const fileDispenses = (
  allWithIds: SectionedList.Type<RecordWithProvisionalId>
): Effect.Effect<SectionedList.Type<RecordWithProvisionalId>, never, LiteralReferenceMap.InForce> =>
  Effect.flatMap(prescriptionSubjectsOf(SectionedList.rows(allWithIds)), (prescriptionSubjects) =>
    SectionedList.forEach(allWithIds, (recordWithId) =>
      Effect.map(
        takeSubjectFromPrescription(prescriptionSubjects)(recordWithId.resource),
        (resource): RecordWithProvisionalId => ({ ...recordWithId, resource })
      )
    )
  )

/**
 * Every record of a set as Place holds it before anything is chosen for
 * it: each decoded record beside its provisional id, then the records the set's
 * references call for, with each `MedicationDispense` with no `subject` filed
 * on its prescriptions' Patient.
 *
 * @param sectionedList - The set's records, as its format decoded them
 * @param mintId - Mints the id of a keyless record; random outside tests
 * @returns The records with their provisional ids, or the `ParseError` an implied record's
 *   schema rejects it with
 *
 * @remarks
 * Three steps: give every record its provisional id ({@link assignProvisionalIds}); add the
 * records the set's references name and no record of the set is, in a
 * section of their own, last ({@link impliedSectionOf}); and, with the
 * literal reference map over every record in force ({@link literalReferenceMapOf}), file
 * each dispense with no `subject` ({@link fileDispenses}). No reference is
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
    const allWithIds = Option.match(impliedWithIds, {
      onNone: () => decodedWithIds,
      onSome: (section) => SectionedList.append(decodedWithIds, section),
    })
    return yield* fileDispenses(allWithIds).pipe(
      Effect.provideService(
        LiteralReferenceMap.InForce,
        literalReferenceMapOf(SectionedList.rows(allWithIds))
      )
    )
  })

export { recordsWithProvisionalIdsOf, unidentified }
export type { PickedFileIdentity, RecordWithProvisionalId, Type }
