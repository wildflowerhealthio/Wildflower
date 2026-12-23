/**
 * Is about another person: whether an incoming record and its identity match
 * are about two people, though they share an identifier. Sources reuse
 * numbers.
 *
 * @packageDocumentation
 */
import {
  IdentifierUnion,
  MatchGrade,
  MatchQuery,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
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
import { Option } from 'effect'

import type { Difference } from '../../domain/index.ts'
import { IncomingResource, RecordWithCandidates } from '../../domain/index.ts'

/**
 * Whether `incoming`, a Patient or a Practitioner, and `existing`, its
 * identity match, have no name in common (`MatchGrade.namesAgree`), and
 * `incoming` carries an identifier `existing` lacks.
 *
 * @remarks
 * A record that brings no identifier is one `existing` already stands for:
 * two people the reviewer merged, or one whose name changed, are not asked
 * about each time they are imported.
 */
const isUnderAnotherName = (incoming: FhirResource, existing: FhirResource): boolean =>
  ResourceMatch.isMatchedByName(incoming) &&
  !MatchGrade.namesAgree(incoming, existing) &&
  IdentifierUnion.missingFrom(MatchQuery.qualifiedIdentifiersOf(existing), incoming).length > 0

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
 * - it names one of them: whether the two are born on different days, or are
 *   called differently ({@link isUnderAnotherName});
 * - its literal names none of them: another person;
 * - `None` when the matches cannot tell: a logical reference no match
 *   answers to, or the literal `patient` is itself written under.
 */
const namesAnotherThan = (
  patient: RecordWithCandidates.Type,
  existingPatient: ReferenceType
): Option.Option<boolean> => {
  const literal = existingPatient.reference
  const match = matchesOf(patient).find((stored) => namesStored(existingPatient, stored))
  if (match !== undefined) {
    const incomingPatient = IncomingResource.resourceOf(patient)
    return Option.some(
      MatchGrade.areBornOnDifferentDays(incomingPatient, match) ||
        isUnderAnotherName(incomingPatient, match)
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
 *   (`MatchGrade.areBornOnDifferentDays`);
 * - any others, when the server record's patient is another than `patient`
 *   ({@link namesAnotherThan}); where that cannot be told, when both name a
 *   patient (`namesPatient`) and the field they do it in is one of
 *   `differences`.
 *
 * @param incoming - The record's resource
 * @param patient - The Patient of the import `incoming` names as its
 *   patient; `None` when the import holds none
 * @param existing - The identity match, with what has accumulated into it applied
 * @param differences - The differences of `incoming` from `existing`
 */
const isAboutAnotherPerson = ({
  incoming,
  patient,
  existing,
  differences,
}: {
  readonly incoming: FhirResource
  readonly patient: Option.Option<RecordWithCandidates.Type>
  readonly existing: FhirResource
  readonly differences: readonly Difference.Type[]
}): boolean => {
  if (MatchGrade.areBornOnDifferentDays(incoming, existing)) return true
  return Option.all([patient, patientReferenceOf(existing)]).pipe(
    Option.flatMap(([incomingPatient, existingPatient]) =>
      namesAnotherThan(incomingPatient, existingPatient)
    ),
    Option.getOrElse(
      () =>
        Option.exists(patientFieldOf(incoming), (patientField) =>
          differences.some(({ field }) => field === patientField)
        ) && [incoming, existing].every(namesPatient)
    )
  )
}

export { isAboutAnotherPerson, isUnderAnotherName }
