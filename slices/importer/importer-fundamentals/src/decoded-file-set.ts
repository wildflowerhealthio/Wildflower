/**
 * One file set as its format decoded it: the picked files read together, and
 * the records read out of them, before Place makes them the
 * device's.
 *
 * @packageDocumentation
 */
import {
  adopt as adoptRecord,
  DetachedResource,
  randomResourceId,
  LiteralReferenceMap,
} from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResourceWithId,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Either, Option, type ParseResult, pipe } from 'effect'

import type * as AdoptedFileSet from './adopted-file-set.ts'
import type * as FileSetNote from './file-set-note.ts'
import type * as FileSetRecord from './file-set-record.ts'
import type * as FileSetRow from './file-set-row.ts'
import type * as PickedFile from './picked-file.ts'
import * as Placeholder from './placeholder.ts'
import * as ProvisionalId from './provisional-id.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * A record's review title, the one title every record of a set is reviewed
 * under, read off its provisional id: for a keyed record, the literal reference Place
 * writes it under, `<Type>/<id>`, its derived id; for a keyless record, whose
 * minted id changes on every re-decode, its type and its importer-assigned key, `<Type>
 * (<importerAssignedKey>)`.
 *
 * @param provisionalId - The provisional id of the record
 * @param importerAssignedKey - The record's importer-assigned key
 */
const writtenReferenceTitle = (
  provisionalId: ProvisionalId.Type,
  importerAssignedKey: string
): string =>
  ProvisionalId.match(provisionalId, {
    Derived: ProvisionalId.literalReference,
    Minted: ({ resourceType }) => `${resourceType} (${importerAssignedKey})`,
  })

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
interface PickedFileIdentity {
  readonly pickedFile: PickedFile.Type
  readonly identifiedAs: Option.Option<IdentifierAndReference.IdentifierType>
}

/**
 * One file set's decode, exactly as a format's `decodeFileSet` returns it: its
 * picked files, in the order they were picked, each with what it identifies
 * itself as, its records in sections, each under its local key, and its notes.
 *
 * @remarks
 * A decoder builds one section per report, study or response URL: LifeLabs
 * one per report, DICOM one per study, the HAR importer one per response URL.
 * Each decoder writes or detaches its records itself, so a section carries no
 * source base URL or system: everything Place needs to place a
 * record is on the record. A set's source files are minted by Place, never decoded.
 */
interface Type {
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFileIdentity>
  readonly sectionedList: SectionedList.Type<FileSetRecord.Type>
  readonly notes: readonly FileSetNote.Type[]
}

/** `pickedFile`, identifying as nothing: a picked file of a format whose files do not name themselves. */
const unidentified = (pickedFile: PickedFile.Type): PickedFileIdentity => ({
  pickedFile,
  identifiedAs: Option.none(),
})

/**
 * The entries a placed record gives its set's literal reference map: one for each
 * qualified identifier of a keyed record, its key and every other, each
 * resolving to the literal reference the record is written under; none for a
 * keyless record, which no identifier names.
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
              logicalReference: LogicalReference.make(derived.resourceType, identifier),
              literalReference: ProvisionalId.literalReference(derived),
            }))
        : [],
    Minted: () => [],
  })

/**
 * One record of a set beside its provisional id, decided before any record of the set is
 * adopted, and whether it is a placeholder the set's references call for (no decoder read it).
 */
interface PlacedRecord {
  readonly record: FileSetRecord.Type
  readonly provisionalId: ProvisionalId.Type
  readonly isPlaceholder: boolean
}

/**
 * The source URL entry a placed record gives its set's literal reference map: one
 * for a keyless record a source served at a URL (`FileSetRecord.sourceUrl`),
 * resolving to the literal reference it is written under; none for a keyed
 * record, which its identifiers name, or one with no source URL.
 */
const sourceUrlEntryOf = ({
  record,
  provisionalId,
}: PlacedRecord): Option.Option<LiteralReferenceMap.SourceUrlEntry> =>
  ProvisionalId.match(provisionalId, {
    Derived: () => Option.none(),
    Minted: (minted) =>
      Option.map(record.sourceUrl, (sourceUrl) => ({
        sourceUrl,
        literalReference: ProvisionalId.literalReference(minted),
      })),
  })

/**
 * The literal reference map of a set's placed records: each record's entries by
 * identifier ({@link literalReferenceEntriesOf}) and by source URL
 * ({@link sourceUrlEntryOf}).
 */
const literalReferenceMapOf = (placedRecords: readonly PlacedRecord[]): LiteralReferenceMap.Type =>
  LiteralReferenceMap.of(
    placedRecords.flatMap(({ record, provisionalId }) =>
      literalReferenceEntriesOf(provisionalId, record.resource)
    ),
    Arr.filterMap(placedRecords, sourceUrlEntryOf)
  )

/** The title of the section a set's placeholders are reviewed in, the last of its sections. */
const PLACEHOLDER_SECTION_TITLE = 'Placeholders'

/**
 * Provisional ids: each decoded record beside its provisional id (`ProvisionalId.make`), a keyed
 * record's id derived from its key and a keyless one's minted, in record
 * order, none a placeholder.
 *
 * @remarks
 * As a FHIR server processing a transaction bundle first decides the id
 * every entry is stored under, before it rewrites any reference between them.
 */
const assignProvisionalIds = (
  sectionedList: SectionedList.Type<FileSetRecord.Type>,
  mintId: () => string
): SectionedList.Type<PlacedRecord> =>
  SectionedList.map(sectionedList, (record): PlacedRecord => ({
    record,
    provisionalId: ProvisionalId.make(record.resource, mintId),
    isPlaceholder: false,
  }))

/**
 * A logical reference of a set to a record no record of the set is, beside
 * what the reference says of it, its `display`, and the local key of the
 * record holding it.
 */
interface PlaceholderTarget {
  readonly logicalReference: LogicalReference.Type
  readonly display: string
  readonly referencingLocalKey: string
}

/**
 * Every reference of `placedRecords`, at any depth, in record order, that
 * names a record the set does not hold: a logical reference
 * (`LogicalReference.tryFromReference`) with a `display` that no record of the
 * set holds by any identifier (`LiteralReferenceMap.holds` of `heldLiteralReferenceMap`).
 */
const placeholderTargetsOf = (
  placedRecords: readonly PlacedRecord[],
  heldLiteralReferenceMap: LiteralReferenceMap.Type
): readonly PlaceholderTarget[] =>
  pipe(
    placedRecords,
    Arr.flatMap(({ record }) =>
      Arr.filterMap(ResourceReferences.collect(record.resource), ({ reference }) =>
        Option.all({
          logicalReference: LogicalReference.tryFromReference(reference),
          display: Option.fromNullable(reference.display),
          referencingLocalKey: Option.some(record.localKey),
        })
      )
    ),
    Arr.filter(
      ({ logicalReference }) =>
        !LiteralReferenceMap.holds(heldLiteralReferenceMap, logicalReference)
    )
  )

/**
 * Placeholders: the section of the placeholders the references of
 * `decodedPlaced` call for, `None` when they call for none. Each record is one a logical reference
 * names and no record of the set holds ({@link placeholderTargetsOf}), built for
 * its type by `Placeholder.tryFromLogicalReference`, keyed by the
 * reference's identifier and named by its display, under a local key read off
 * the record holding it (`Placeholder.localKeyOf`), and a placeholder. Its provisional id is
 * the reference's own (`ProvisionalId.derived`): a placeholder is keyed by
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
 * (`Placeholder.tryFromLogicalReference`) call for none, so it is left as
 * the source wrote it.
 *
 * @returns The section, or the `ParseError` a placeholder's schema
 *   rejects it with
 */
const placeholderSectionOf = (
  decodedPlaced: readonly PlacedRecord[]
): Either.Either<Option.Option<Section.Type<PlacedRecord>>, ParseResult.ParseError> =>
  pipe(
    placeholderTargetsOf(decodedPlaced, literalReferenceMapOf(decodedPlaced)),
    Arr.dedupeWith((left, right) =>
      LogicalReference.equivalence(left.logicalReference, right.logicalReference)
    ),
    Arr.filterMap(({ logicalReference, display, referencingLocalKey }) =>
      Option.map(
        Placeholder.tryFromLogicalReference(logicalReference, display),
        Either.map((resource): PlacedRecord => ({
          record: {
            localKey: Placeholder.localKeyOf(referencingLocalKey, logicalReference),
            resource,
            sourceUrl: Option.none(),
          },
          provisionalId: ProvisionalId.derived(
            resource.resourceType,
            logicalReference.identifier[0]
          ),
          isPlaceholder: true,
        }))
      )
    ),
    Either.all,
    Either.map((placeholder) =>
      Option.map(
        Option.liftPredicate(placeholder, Arr.isNonEmptyReadonlyArray),
        (nonEmptyPlaceholders) => Section.make(PLACEHOLDER_SECTION_TITLE, nonEmptyPlaceholders)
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
 * written under, the `subject` of each of its copies that names a Patient of
 * the set ({@link patientReferenceIfInSet}): empty for a request none of whose
 * copies does.
 *
 * @remarks
 * Only a keyed request is one a reference resolves to; a keyless one's
 * minted reference never is. A request has several copies when the set holds
 * it more than once under one key.
 */
type PrescriptionSubjects = ReadonlyMap<string, readonly PrescriptionSubject[]>

/** The {@link PrescriptionSubjects} of a set's placed records. */
const prescriptionSubjectsOf = (
  placedRecords: readonly PlacedRecord[]
): Effect.Effect<PrescriptionSubjects, never, LiteralReferenceMap.InForce> =>
  Effect.reduce(
    placedRecords,
    new Map<string, readonly PrescriptionSubject[]>(),
    (prescriptionSubjects, { record: { resource }, provisionalId }) => {
      if (resource.resourceType !== 'MedicationRequest' || provisionalId._tag !== 'Derived') {
        return Effect.succeed(prescriptionSubjects)
      }
      const literalReference = ProvisionalId.literalReference(provisionalId)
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
 * `MedicationRequest` of the set has a copy naming a Patient of the set, at
 * least one does, and every copy that names one names the same Patient.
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
 * File each `MedicationDispense` of `allPlaced` with no `subject` on the person
 * its prescriptions agree it is for ({@link takeSubjectFromPrescription}),
 * by the literal reference map in force.
 */
const fileDispenses = (
  allPlaced: SectionedList.Type<PlacedRecord>
): Effect.Effect<SectionedList.Type<PlacedRecord>, never, LiteralReferenceMap.InForce> =>
  Effect.flatMap(prescriptionSubjectsOf(SectionedList.rows(allPlaced)), (prescriptionSubjects) =>
    SectionedList.forEach(allPlaced, (placed) =>
      Effect.map(
        takeSubjectFromPrescription(prescriptionSubjects)(placed.record.resource),
        (resource): PlacedRecord => ({ ...placed, record: { ...placed.record, resource } })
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
 * @returns The placed records, or the `ParseError` a placeholder's
 *   schema rejects it with
 *
 * @remarks
 * Three steps: give every record its provisional id ({@link assignProvisionalIds}); add the
 * records the set's references name and no record of the set is, in a
 * section of their own, last ({@link placeholderSectionOf}); and, with the
 * literal reference map over every record in force ({@link literalReferenceMapOf}), file
 * each dispense with no `subject` ({@link fileDispenses}). Both {@link adopt}
 * and the import plan's file sets (`importer-core`'s `fileSetsOf`) read a set's
 * records through it.
 */
const placedRecordsOf = (
  sectionedList: SectionedList.Type<FileSetRecord.Type>,
  mintId: () => string
): Effect.Effect<SectionedList.Type<PlacedRecord>, ParseResult.ParseError> =>
  Effect.gen(function* () {
    const decodedPlaced = assignProvisionalIds(sectionedList, mintId)
    const placeholdersPlaced = yield* placeholderSectionOf(SectionedList.rows(decodedPlaced))
    const allPlaced = Option.match(placeholdersPlaced, {
      onNone: () => decodedPlaced,
      onSome: (section) => SectionedList.append(decodedPlaced, section),
    })
    return yield* fileDispenses(allPlaced).pipe(
      Effect.provideService(
        LiteralReferenceMap.InForce,
        literalReferenceMapOf(SectionedList.rows(allPlaced))
      )
    )
  })

/**
 * The row of `placed` holding `resource`: keyed by its importer-assigned key (the
 * set's `keyPrefix` and its local key), titled by {@link writtenReferenceTitle}
 * and saying whether it is a placeholder.
 */
const rowOf = (
  keyPrefix: string,
  { record, provisionalId, isPlaceholder }: PlacedRecord,
  resource: FhirResourceWithId
): FileSetRow.Type => {
  const importerAssignedKey = `${keyPrefix}${record.localKey}`
  return {
    importerAssignedKey,
    title: writtenReferenceTitle(provisionalId, importerAssignedKey),
    isPlaceholder,
    resource,
  }
}

/**
 * Adopt: each placed record of `allPlaced` given its provisional id, its logical
 * references the literal reference map in force resolves made literal, in its
 * row ({@link rowOf}).
 */
const adoptRecords = (
  allPlaced: SectionedList.Type<PlacedRecord>,
  keyPrefix: string
): Effect.Effect<SectionedList.Type<FileSetRow.Type>, never, LiteralReferenceMap.InForce> =>
  SectionedList.forEach(allPlaced, (placed) =>
    Effect.map(adoptRecord(placed.record.resource, placed.provisionalId.id), (resource) =>
      rowOf(keyPrefix, placed, resource)
    )
  )

/**
 * A placed record in its row (a `FileSetRow`), under its provisional id and with
 * its references as decoded: what a format's hooks are given when the import
 * plan, not the set, decides where each reference lands.
 */
interface PlacedRow extends FileSetRow.Type {
  readonly placed: PlacedRecord
}

/**
 * Each placed record of `allPlaced` in its row ({@link rowOf}), its
 * record given its provisional id and nothing else: no reference is resolved.
 */
const placedRowsOf = (
  allPlaced: SectionedList.Type<PlacedRecord>,
  keyPrefix: string
): SectionedList.Type<PlacedRow> =>
  SectionedList.map(allPlaced, (placed) => ({
    ...rowOf(keyPrefix, placed, { ...placed.record.resource, id: placed.provisionalId.id }),
    placed,
  }))

/**
 * A file set's records adopted beside its notes: the set read on its own, as
 * one transaction of it alone would write it, each record under its
 * provisional id and its references to records of the set resolved. The import
 * plan reads a set through {@link placedRecordsOf} instead and lands its
 * references across the whole batch; a set adopted here is one read outside
 * an import (the LifeLabs synthetic-data generator's reports).
 *
 * @param decoded - The set's records and notes, as its format decoded them
 * @param keyPrefix - What every importer-assigned key of the set starts with
 * @param mintId - Mints the id of a keyless record; random outside tests
 * @returns The adopted file set, or the `ParseError` a placeholder's schema
 *   rejects it with
 *
 * @remarks
 * As a FHIR server processes one transaction bundle: place every record
 * ({@link placedRecordsOf}: each record given its provisional id, the records the set's
 * references call for added, each `MedicationDispense` with no `subject` filed
 * on the Patient of the prescriptions of the set it names); build the
 * literal reference map over every record, the placeholders included
 * ({@link literalReferenceMapOf}), and put it in force (`LiteralReferenceMap.InForce`);
 * and adopt each record ({@link adoptRecords}). A logical reference resolves
 * when the set holds a keyed record it names by any of that record's
 * identifiers, whichever section holds it. One that names a record the set
 * does not hold and calls for no placeholder, a keyless one, or an identifier two
 * records of the set share, stays logical. A literal
 * reference or an `Attachment.url` resolves when it spells the source URL of
 * a keyless record of the set ({@link sourceUrlEntryOf}): a `Binary` a
 * FHIR server served, by the server's URL for it.
 *
 * Each row's importer-assigned key is `keyPrefix` before the record's local key; the
 * prefix of the set's first picked file (`FormatDecode.keyPrefix`) keeps one
 * set's keys from colliding with another's.
 */
const adopt = (
  decoded: Pick<Type, 'sectionedList' | 'notes'>,
  keyPrefix: string,
  mintId: () => string = randomResourceId
): Effect.Effect<AdoptedFileSet.Type, ParseResult.ParseError> =>
  Effect.gen(function* () {
    const allPlaced = yield* placedRecordsOf(decoded.sectionedList, mintId)
    const sectionedList = yield* adoptRecords(allPlaced, keyPrefix).pipe(
      Effect.provideService(
        LiteralReferenceMap.InForce,
        literalReferenceMapOf(SectionedList.rows(allPlaced))
      )
    )
    return { sectionedList, notes: decoded.notes }
  })

export { adopt, placedRecordsOf, placedRowsOf, unidentified, writtenReferenceTitle }
export type { PickedFileIdentity, PlacedRecord, PlacedRow, Type }
