/**
 * Settle medication dispense subjects: which person each fill of an import is
 * for, read from every copy of it and from the prescriptions it names.
 *
 * A **fill** is a `MedicationDispense`. A **copy** of a record is one of its
 * file-set records: what one file set says of it.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Equal, HashMap, HashSet, Option, pipe } from 'effect'

import {
  type FileSetRecord,
  IncomingRecord,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
} from '../../domain/index.ts'
import { ambiguousIdentifiersAmong, type IdentifierOwner } from './locate-references.ts'

/**
 * Who a reference names, so that two references can be compared by the
 * person rather than by how each spells them: equal (`Equal.equals`) when
 * they name one person.
 */
type PersonNamed = Data.TaggedEnum<{
  /** Someone this import holds a record of, however the reference spells them. */
  InImport: { readonly recordKey: RecordKey.Type }
  /** Someone the reference leads to no one record of in this import, known only by what it says. */
  OutsideImport: { readonly referenceText: string }
}>
const { InImport, OutsideImport } = Data.taggedEnum<PersonNamed>()

/** Whether `reference` names a contained resource, one inside the record that holds the reference. */
const isContained = ({ reference }: ReferenceType): boolean => reference?.startsWith('#') ?? false

/**
 * Who `reference` names, or `None` when it names no one that another record's
 * reference could be compared with.
 */
const personNamedBy = (
  recordKeyIndex: RecordKeyIndex.Type,
  reference: ReferenceType
): Option.Option<PersonNamed> => {
  // The usual case: the person's own record was picked too, in any file.
  const recordKey = RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, reference)
  if (Option.isSome(recordKey)) return Option.some(InImport({ recordKey: recordKey.value }))

  // No file holds them, and the source gives their identifier: a Shoppers
  // session with no customer response, whose prescriptions still give a patient id.
  const logicalReference = LogicalReference.tryFromReference(reference)
  if (Option.isSome(logicalReference)) {
    return Option.some(
      OutsideImport({ referenceText: LogicalReference.key(logicalReference.value) })
    )
  }

  // Only a display, or an identifier too incomplete to look anyone up by.
  if (reference.reference === null) return Option.none()

  // It means nothing in any record but the one that holds it.
  if (isContained(reference)) return Option.none()

  // No file holds them, and the source gives their address on its server. As a
  // JSON string it starts with a quote, and a logical reference's key with a
  // bracket, so neither is ever taken for the other.
  return Option.some(OutsideImport({ referenceText: JSON.stringify(reference.reference) }))
}

/** A `subject` one copy of a record states, beside who it names ({@link personNamedBy}). */
interface StatedSubject {
  readonly subject: ReferenceType
  readonly person: Option.Option<PersonNamed>
}

/** The subjects each record's copies state, by the record's key, from the least to the most prevailing copy (`IncomingRecord.leastToMostPrevailing`). A record no copy of which states one is absent. */
type StatedSubjectsByRecord = HashMap.HashMap<
  RecordKey.Type,
  Arr.NonEmptyReadonlyArray<StatedSubject>
>

/** A file-set record whose resource is of `TResourceType`. */
type FileSetRecordOf<TResourceType extends FhirResourceWithoutId['resourceType']> =
  FileSetRecord.Type & {
    readonly resource: Extract<FhirResourceWithoutId, { readonly resourceType: TResourceType }>
  }

const isDispense = (
  fileSetRecord: FileSetRecord.Type
): fileSetRecord is FileSetRecordOf<'MedicationDispense'> =>
  fileSetRecord.resource.resourceType === 'MedicationDispense'

const isPrescription = (
  fileSetRecord: FileSetRecord.Type
): fileSetRecord is FileSetRecordOf<'MedicationRequest'> =>
  fileSetRecord.resource.resourceType === 'MedicationRequest'

/** The subjects `fileSetRecords`, the copies of any number of records, state for each record. */
const statedSubjectsOf = (
  recordKeyIndex: RecordKeyIndex.Type,
  fileSetRecords: readonly FileSetRecordOf<'MedicationDispense' | 'MedicationRequest'>[]
): StatedSubjectsByRecord => {
  const stated = Arr.filterMap(fileSetRecords, (fileSetRecord) =>
    Option.map(Option.fromNullable(fileSetRecord.resource.subject), (subject) => ({
      recordKey: RecordKeyed.keyOf(fileSetRecord),
      subject,
      person: personNamedBy(recordKeyIndex, subject),
    }))
  )
  return HashMap.fromIterable(
    groupInOrder(stated, ({ recordKey }) => recordKey).map(
      ({ key, items }) => [key, items] as const
    )
  )
}

/** The prescriptions `dispenses`, the copies of any number of fills, name for each fill, by the fill's key. */
const authorizingPrescriptionsOf = (
  dispenses: readonly FileSetRecordOf<'MedicationDispense'>[]
): HashMap.HashMap<RecordKey.Type, readonly ReferenceType[]> =>
  HashMap.fromIterable(
    groupInOrder(dispenses, RecordKeyed.keyOf).map(
      ({ key, items: copies }) =>
        [key, copies.flatMap(({ resource }) => resource.authorizingPrescription)] as const
    )
  )

/** Those of `statedSubjects` that name someone, leaving out a bare display and a contained resource. */
const subjectsNamingSomeone = (
  statedSubjects: readonly StatedSubject[]
): readonly StatedSubject[] => statedSubjects.filter(({ person }) => Option.isSome(person))

/**
 * The last of `statedSubjects`, as the copy that prevails spells it, when
 * there is one and they all name the same person; `None` otherwise.
 */
const subjectIfAllNameOnePerson = (
  statedSubjects: readonly StatedSubject[]
): Option.Option<ReferenceType> =>
  pipe(
    Arr.last(statedSubjects),
    Option.filter((last) =>
      statedSubjects.every(({ person }) => Equal.equals(person, last.person))
    ),
    Option.map(({ subject }) => subject)
  )

/**
 * The `subject` of the prescriptions a fill names, when they agree on one
 * Patient; `None` when they do not, or say too little to tell.
 *
 * @param ambiguousIdentifiers - The identifiers several records carry and
 *   none owns (`ambiguousIdentifiersAmong`)
 * @param authorizingPrescriptions - The references to its prescriptions every
 *   copy of the fill holds; one that leads to no record of the import, and is
 *   not by an ambiguous identifier, is left out
 *
 * @remarks
 * They agree when each prescription has a copy naming someone, and every copy
 * that names someone names the same Patient. So one prescription that says
 * nothing of who it is for is enough for `None`: it may be for someone else.
 * So is a reference by an ambiguous identifier: the import holds the
 * prescription, and cannot tell which it is.
 */
const subjectIfPrescriptionsAgree = (
  recordKeyIndex: RecordKeyIndex.Type,
  ambiguousIdentifiers: HashSet.HashSet<LogicalReference.Key>,
  prescriptionSubjects: StatedSubjectsByRecord,
  authorizingPrescriptions: readonly ReferenceType[]
): Option.Option<ReferenceType> => {
  const couldBeAnyOfSeveral = (prescription: ReferenceType): boolean =>
    Option.isNone(RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, prescription)) &&
    Option.exists(LogicalReference.tryFromReference(prescription), (logicalReference) =>
      HashSet.has(ambiguousIdentifiers, LogicalReference.key(logicalReference))
    )
  if (authorizingPrescriptions.some(couldBeAnyOfSeveral)) return Option.none()

  return pipe(
    authorizingPrescriptions,
    Arr.filterMap((prescription) =>
      pipe(
        RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, prescription),
        Option.flatMap((recordKey) => HashMap.get(prescriptionSubjects, recordKey)),
        Option.map(subjectsNamingSomeone)
      )
    ),
    Option.liftPredicate(Arr.every(Arr.isNonEmptyReadonlyArray)),
    Option.map(Arr.flatten),
    Option.filter(Arr.some(({ subject }) => subject.type === 'Patient')),
    Option.flatMap(subjectIfAllNameOnePerson)
  )
}

/**
 * `records` with each fill (`MedicationDispense`) on the person the import
 * says it is for:
 *
 * 1. The one the fill's own file-set records name, whichever of them
 *    prevails; no one when they name different ones.
 * 2. When none of them names anyone, the one the prescriptions they name
 *    agree on ({@link subjectIfPrescriptionsAgree}), as the prescription
 *    spells it.
 * 3. When they do not agree, the `subject` the most prevailing of them to
 *    state one gives (`IncomingRecord.leastToMostPrevailing`), which
 *    says too little to tell who it is, such as a `display` alone; no one
 *    when none states any.
 *
 * A fill one of whose file-set records names a contained resource, and no
 * one else, keeps the `subject` it has: that resource is a person, whom
 * nothing can compare with its prescriptions'. Any record but a fill is as it
 * was.
 *
 * @param identifierOwners - Each identifier `records` carry, beside its owner
 *   (`identifierOwnersOf`)
 * @param recordKeyIndex - The record key index of `records`
 * @param fileSetRecords - Every file-set record of the import, in plan order
 * @param records - The records they are (`IncomingRecord.incomingRecordsOf`)
 *
 * @remarks
 * A source may know who a prescription is for but not who one of its fills
 * was for: Shoppers' history feed names only the account, so its fills name
 * no one. An account can manage several people, so who a fill is for is read
 * only from the fill's own copies and the prescriptions it names.
 *
 * Which subjects are stated decides who a fill is for, never the order they
 * come in, so the same files picked in another order put it on the same
 * person. When the import can tell who that is, which copy prevails decides
 * only which spelling of them is kept. When it cannot, it decides which
 * `display` is kept, and whether a contained resource is: it is inside one
 * copy, and goes with it when another prevails.
 */
const settleMedicationDispenseSubjects = (
  identifierOwners: readonly IdentifierOwner[],
  recordKeyIndex: RecordKeyIndex.Type,
  fileSetRecords: readonly FileSetRecord.Type[],
  records: readonly IncomingRecord.Type[]
): readonly IncomingRecord.Type[] => {
  const dispenses = Arr.sort(
    fileSetRecords.filter(isDispense),
    IncomingRecord.leastToMostPrevailing
  )
  const prescriptions = Arr.sort(
    fileSetRecords.filter(isPrescription),
    IncomingRecord.leastToMostPrevailing
  )
  const ambiguousIdentifiers = ambiguousIdentifiersAmong(identifierOwners)
  const fillSubjects = statedSubjectsOf(recordKeyIndex, dispenses)
  const authorizingPrescriptions = authorizingPrescriptionsOf(dispenses)
  const prescriptionSubjects = statedSubjectsOf(recordKeyIndex, prescriptions)
  return records.map((record) => {
    if (record.resource.resourceType !== 'MedicationDispense') return record

    const statedSubjects = Option.getOrElse(
      HashMap.get(fillSubjects, RecordKeyed.keyOf(record)),
      (): readonly StatedSubject[] => []
    )
    const namingSomeone = subjectsNamingSomeone(statedSubjects)
    if (Arr.isNonEmptyReadonlyArray(namingSomeone)) {
      return IncomingRecord.withMedicationDispenseSubject(
        record,
        subjectIfAllNameOnePerson(namingSomeone)
      )
    }

    if (statedSubjects.some(({ subject }) => isContained(subject))) return record

    const prescribedSubject = subjectIfPrescriptionsAgree(
      recordKeyIndex,
      ambiguousIdentifiers,
      prescriptionSubjects,
      Option.getOrElse(HashMap.get(authorizingPrescriptions, RecordKeyed.keyOf(record)), () => [])
    )
    const lastStatedSubject = Option.map(Arr.last(statedSubjects), ({ subject }) => subject)
    return IncomingRecord.withMedicationDispenseSubject(
      record,
      Option.orElse(prescribedSubject, () => lastStatedSubject)
    )
  })
}

export { settleMedicationDispenseSubjects }
