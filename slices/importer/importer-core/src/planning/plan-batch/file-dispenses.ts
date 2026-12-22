/**
 * File dispenses: which person each fill of an import is for, read from every
 * copy of it and from the prescriptions it names.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Equal, HashMap, Option, pipe } from 'effect'

import {
  type FileSetRecord,
  IncomingRecord,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
} from '../../domain/index.ts'

/** The types whose stated subjects say who a fill is for: the fill itself, and the prescription it fills. */
type FillingResourceType = 'MedicationDispense' | 'MedicationRequest'

/**
 * A `subject` one file-set record states, beside what it names
 * ({@link namedBy}): `None` when it names no one, as a `display` alone or a
 * contained resource does.
 */
interface StatedSubject {
  readonly subject: ReferenceType
  readonly named: Option.Option<RecordKey.Type | string>
}

/** Under each record's key, every subject its file-set records state, in plan order. */
type StatedSubjects = HashMap.HashMap<RecordKey.Type, Arr.NonEmptyReadonlyArray<StatedSubject>>

/**
 * What `subject` names, equal (`Equal.equals`) for two references that name
 * one record: the key of the record of the import it names
 * (`RecordKeyIndex.recordKeyNamedBy`), however it is spelt; else its logical
 * reference's key; else its literal.
 *
 * @remarks
 * A contained reference (`#id`) names a resource inside the one that holds
 * it, so it says nothing outside that resource.
 */
const namedBy = (
  recordKeyIndex: RecordKeyIndex.Type,
  subject: ReferenceType
): Option.Option<RecordKey.Type | string> =>
  pipe(
    RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, subject),
    Option.orElse(() =>
      Option.map(LogicalReference.tryFromReference(subject), LogicalReference.key)
    ),
    Option.orElse(() =>
      Option.filter(Option.fromNullable(subject.reference), (literal) => !literal.startsWith('#'))
    )
  )

/** The {@link StatedSubjects} of the records of `resourceType` among `fileSetRecords`. */
const statedSubjectsOf = (
  resourceType: FillingResourceType,
  recordKeyIndex: RecordKeyIndex.Type,
  fileSetRecords: readonly FileSetRecord.Type[]
): StatedSubjects => {
  const stated = Arr.filterMap(fileSetRecords, (fileSetRecord) => {
    const { resource } = fileSetRecord
    return resource.resourceType === resourceType && resource.subject !== null
      ? Option.some({
          key: RecordKeyed.keyOf(fileSetRecord),
          subject: resource.subject,
          named: namedBy(recordKeyIndex, resource.subject),
        })
      : Option.none()
  })
  return HashMap.fromIterable(
    groupInOrder(stated, ({ key }) => key).map(({ key, items }) => [key, items] as const)
  )
}

/**
 * The last of `statedSubjects`, when there is one and they all name the same
 * record; `None` otherwise. The last, since the last copy of a record is the
 * one that prevails, so a subject it states is kept as it spells it.
 */
const subjectIfAgreed = (statedSubjects: readonly StatedSubject[]): Option.Option<ReferenceType> =>
  pipe(
    Arr.last(statedSubjects),
    Option.filter((last) => statedSubjects.every(({ named }) => Equal.equals(named, last.named))),
    Option.map(({ subject }) => subject)
  )

/** Those of `statedSubjects` that name someone. */
const namingSomeone = (statedSubjects: readonly StatedSubject[]): readonly StatedSubject[] =>
  statedSubjects.filter(({ named }) => Option.isSome(named))

/**
 * The `subject` the prescriptions a fill names agree it is for: `None`
 * unless every one of `authorizingPrescriptions` that names a
 * `MedicationRequest` of the import has a file-set record naming a Patient,
 * at least one does, and every file-set record that names one names the same.
 */
const prescriptionSubjectIfAgreed = (
  recordKeyIndex: RecordKeyIndex.Type,
  prescriptionSubjects: StatedSubjects,
  authorizingPrescriptions: readonly ReferenceType[]
): Option.Option<ReferenceType> =>
  pipe(
    authorizingPrescriptions,
    Arr.filterMap((prescription) =>
      pipe(
        RecordKeyIndex.recordKeyNamedBy(recordKeyIndex, prescription),
        Option.flatMap((key) => HashMap.get(prescriptionSubjects, key)),
        Option.map((statedSubjects) =>
          namingSomeone(statedSubjects).filter(({ subject }) => subject.type === 'Patient')
        )
      )
    ),
    Option.liftPredicate(Arr.every(Arr.isNonEmptyReadonlyArray)),
    Option.flatMap((patientsOfEach) => subjectIfAgreed(patientsOfEach.flat()))
  )

/**
 * `records` with each fill (`MedicationDispense`) on the person the import
 * says it is for:
 *
 * 1. The one the fill's own file-set records name, whichever of them
 *    prevails; no one when they name different ones.
 * 2. When none of them states a `subject`, the one its prescriptions agree on
 *    ({@link prescriptionSubjectIfAgreed}), as the prescription spells it; no
 *    one when they do not agree.
 *
 * A fill whose file-set records state only a `subject` that names no one
 * ({@link StatedSubject}), and any other record, is as it was.
 *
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
 * person.
 */
const fileDispenses = (
  recordKeyIndex: RecordKeyIndex.Type,
  fileSetRecords: readonly FileSetRecord.Type[],
  records: readonly IncomingRecord.Type[]
): readonly IncomingRecord.Type[] => {
  const fillSubjects = statedSubjectsOf('MedicationDispense', recordKeyIndex, fileSetRecords)
  const prescriptionSubjects = statedSubjectsOf('MedicationRequest', recordKeyIndex, fileSetRecords)
  return records.map((record) => {
    const { resource: fill } = record
    if (fill.resourceType !== 'MedicationDispense') return record
    const subject = pipe(
      HashMap.get(fillSubjects, RecordKeyed.keyOf(record)),
      Option.match({
        onNone: () =>
          prescriptionSubjectIfAgreed(
            recordKeyIndex,
            prescriptionSubjects,
            fill.authorizingPrescription
          ),
        onSome: (statedSubjects) =>
          Arr.match(namingSomeone(statedSubjects), {
            onEmpty: () => Option.fromNullable(fill.subject),
            onNonEmpty: subjectIfAgreed,
          }),
      })
    )
    return IncomingRecord.withResource(record, { ...fill, subject: Option.getOrNull(subject) })
  })
}

export { fileDispenses }
