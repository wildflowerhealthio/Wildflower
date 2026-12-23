/**
 * Is about another person: whether an incoming record and its identity match
 * are about two people, though they share an identifier. Sources reuse
 * numbers.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
  LogicalReference,
  namesPatient,
  patientFieldOf,
  patientReferenceOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { HashMap, Option } from 'effect'

import type { Difference } from '../../domain/index.ts'
import { IncomingResource, RecordWithCandidates } from '../../domain/index.ts'

/** Whether both are Patients, both state a birth date, and the two differ. */
const areBornOnDifferentDays = (first: FhirResource, second: FhirResource): boolean =>
  first.resourceType === 'Patient' &&
  second.resourceType === 'Patient' &&
  first.birthDate !== null &&
  second.birthDate !== null &&
  first.birthDate !== second.birthDate

/**
 * The Patient of the import that gives each server Patient the birth date it
 * lacks, by the server Patient's literal: the first, in merge order, that
 * has it as its one identity match and states a birth date.
 */
type BirthDateGivers = HashMap.HashMap<string, FhirResource>

/** The {@link BirthDateGivers} among `patients`, the Patients of an import, in merge order. */
const birthDateGiversOf = (patients: readonly RecordWithCandidates.Type[]): BirthDateGivers =>
  patients.reduce<BirthDateGivers>((givers, patient) => {
    const resource = IncomingResource.resourceOf(patient)
    const statesBirthDate = resource.resourceType === 'Patient' && resource.birthDate !== null
    return Option.match(onlyElement(RecordWithCandidates.identityMatchesOf(patient)), {
      onNone: () => givers,
      onSome: (match) => {
        const literal = literalReferenceOf(match)
        const isLacking = match.resourceType === 'Patient' && match.birthDate === null
        return statesBirthDate && isLacking && !HashMap.has(givers, literal)
          ? HashMap.set(givers, literal, resource)
          : givers
      },
    })
  }, HashMap.empty())

/** Whether `heldReference` names `stored`: by its literal when it has one, else by an identifier `stored` carries. */
const namesStored = (heldReference: ReferenceType, stored: FhirResourceWithId): boolean =>
  heldReference.reference === null
    ? Option.exists(LogicalReference.tryFromReference(heldReference), (logicalReference) =>
        MatchQuery.qualifiedIdentifiersOf(stored).some((identifier) =>
          LogicalReference.equivalence(
            logicalReference,
            LogicalReference.make(stored.resourceType, identifier)
          )
        )
      )
    : heldReference.reference === literalReferenceOf(stored)

/**
 * The server records that may be the same person as `patient`: its identity
 * matches, then its probable fuzzy matches. A `possible` match is not one:
 * a twin, born the same day with the same family name, is graded so.
 */
const matchesOf = (patient: RecordWithCandidates.Type): readonly FhirResourceWithId[] => [
  ...RecordWithCandidates.identityMatchesOf(patient),
  ...RecordWithCandidates.probableFuzzyMatchesOf(patient),
]

/**
 * Whether `existingPatient`, the reference the server record names its
 * patient by, names another person than `patient`, by `patient`'s matches
 * ({@link matchesOf}):
 *
 * - it names one of them: whether the two are born on different days, by the
 *   birth date the server states or, when it states none, the one another
 *   Patient of the import gives it (`birthDateGivers`);
 * - its literal names none of them: another person;
 * - `None` when the matches cannot tell: a logical reference no match
 *   answers to, or the literal `patient` is itself written under.
 */
const namesAnotherThan = (
  patient: RecordWithCandidates.Type,
  existingPatient: ReferenceType,
  birthDateGivers: BirthDateGivers
): Option.Option<boolean> => {
  const literal = existingPatient.reference
  const match = matchesOf(patient).find((stored) => namesStored(existingPatient, stored))
  if (match !== undefined) {
    const incomingPatient = IncomingResource.resourceOf(patient)
    const giver = HashMap.get(birthDateGivers, literalReferenceOf(match))
    return Option.some(
      [match, ...Option.toArray(giver)].some((account) =>
        areBornOnDifferentDays(incomingPatient, account)
      )
    )
  }
  return literal === null || patient.record.provisionalLiterals.includes(literal)
    ? Option.none()
    : Option.some(true)
}

/**
 * Whether `incoming` and `existing`, its one identity match, are about
 * different people:
 *
 * - two Patients, when they are born on different days
 *   ({@link areBornOnDifferentDays});
 * - any others, when the server record's patient is another than `patient`
 *   ({@link namesAnotherThan}); where that cannot be told, when both name a
 *   patient (`namesPatient`) and the field they do it in is one of
 *   `differences`.
 *
 * @param incoming - The record's resource
 * @param patient - The Patient of the import `incoming` names as its
 *   patient; `None` when the import holds none
 * @param birthDateGivers - Who gives a server Patient the birth date it lacks
 * @param existing - The identity match, with what has accumulated into it applied
 * @param differences - The differences of `incoming` from `existing`
 */
const isAboutAnotherPerson = ({
  incoming,
  patient,
  birthDateGivers,
  existing,
  differences,
}: {
  readonly incoming: FhirResource
  readonly patient: Option.Option<RecordWithCandidates.Type>
  readonly birthDateGivers: BirthDateGivers
  readonly existing: FhirResource
  readonly differences: readonly Difference.Type[]
}): boolean => {
  if (areBornOnDifferentDays(incoming, existing)) return true
  return Option.all([patient, patientReferenceOf(existing)]).pipe(
    Option.flatMap(([incomingPatient, existingPatient]) =>
      namesAnotherThan(incomingPatient, existingPatient, birthDateGivers)
    ),
    Option.getOrElse(
      () =>
        Option.exists(patientFieldOf(incoming), (patientField) =>
          differences.some(({ field }) => field === patientField)
        ) && [incoming, existing].every(namesPatient)
    )
  )
}

export { birthDateGiversOf, isAboutAnotherPerson }
export type { BirthDateGivers }
