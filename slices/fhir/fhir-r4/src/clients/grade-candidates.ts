/**
 * Grading candidates: the stored resources found for a query, each made a
 * match (`ResourceMatch.Type`) by giving it its basis, which its grade is
 * read off. A candidate by identifier answers to an identifier of the
 * query, by carrying it or by sitting under the id derived from it. Every
 * fact its grade is read off is found here: how many answer, what their
 * names agree on, what says two such records are different entities, and
 * how sure it is that their patients are one.
 *
 * The resources of one batch are graded against each other here too, on the
 * same bases ({@link matchingPairsAmong}).
 *
 * @packageDocumentation
 */
import { TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array, Option, Order, pipe } from 'effect'

import { type FhirResourceWithId, sameStoredResource } from '../resources/fhir-resource-with-id.ts'
import type { FhirResource } from '../resources/fhir-resource.ts'
import * as TokenSearchParam from '../resources/search/token-search-param.ts'
import * as EvidenceOfDifferentEntities from './evidence-of-different-entities.ts'
import * as HumanNameMatching from './human-name-matching.ts'
import * as MatchBasis from './match-basis.ts'
import * as MatchGrade from './match-grade.ts'
import * as MatchQuery from './match-query.ts'
import * as PatientOfQuery from './patient-of-query.ts'
import {
  gradeOfPatientMatchBetween,
  isMatchedPatientEvidentlyAnother,
  patientReferencesOfRecordsDifferAsWritten,
} from './records-of-different-patients.ts'
import * as ResourceMatch from './resource-match.ts'

/**
 * What says `stored`, a stored resource that answers to an identifier of
 * `query`, and `queryResource` are different entities, the first of these
 * that holds:
 *
 * - what the two say of themselves
 *   (`EvidenceOfDifferentEntities.betweenResources`): `BirthDatesAtOdds`
 *   for two Patients born on different days, `NamesAtOdds` for two people
 *   no name of whom could be the other's;
 * - `PatientsAtOdds`: the caller gave the stored Patients matched to
 *   the patient `queryResource` names (`PatientOfQuery.MatchedTo`), and
 *   the one `stored` names is evidently another person
 *   (`isMatchedPatientEvidentlyAnother`), or is none of them
 *   (`gradeOfPatientMatch` is `None`) and is named differently as written
 *   (`patientReferencesOfRecordsDifferAsWritten`). Never for a
 *   `patientOfQuery` that is `NotCompared` or `OneOfSeveral`: neither
 *   says which stored Patients the query's patient is.
 *
 * `None` when neither holds. A `gradeOfPatientMatch` of `possible` is no
 * evidence by itself: it says that whose record it is is not known.
 */
const evidenceOfDifferentEntitiesBetween = ({
  queryResource,
  stored,
  patientOfQuery,
  gradeOfPatientMatch,
}: {
  readonly queryResource: FhirResource
  readonly stored: FhirResourceWithId
  readonly patientOfQuery: PatientOfQuery.Type
  readonly gradeOfPatientMatch: Option.Option<MatchGrade.Type>
}): Option.Option<EvidenceOfDifferentEntities.Type> => {
  const isPatientAnother = PatientOfQuery.$match(patientOfQuery, {
    NotCompared: () => false,
    MatchedTo: ({ storedPatients }) =>
      isMatchedPatientEvidentlyAnother(queryResource, storedPatients, stored) ||
      (Option.isNone(gradeOfPatientMatch) &&
        patientReferencesOfRecordsDifferAsWritten(queryResource, stored)),
    OneOfSeveral: () => false,
  })
  return EvidenceOfDifferentEntities.betweenResources(queryResource, stored).pipe(
    Option.orElse(() =>
      isPatientAnother ? Option.some(EvidenceOfDifferentEntities.PatientsAtOdds()) : Option.none()
    )
  )
}

/**
 * How sure it is that the patient of `stored` is the patient
 * `queryResource` names, knowing `patientOfQuery`:
 *
 * - `NotCompared`: `None`, nothing is said of the two patients;
 * - `MatchedTo`: the grade of the match between them
 *   (`gradeOfPatientMatchBetween`), `None` when `stored` names none of the
 *   stored Patients matched;
 * - `OneOfSeveral`: `possible`, since which patient the query names is not
 *   known, whatever patient `stored` names and however it names them.
 */
const gradeOfPatientMatchKnowing = (
  patientOfQuery: PatientOfQuery.Type,
  queryResource: FhirResource,
  stored: FhirResourceWithId
): Option.Option<MatchGrade.Type> =>
  PatientOfQuery.$match(patientOfQuery, {
    NotCompared: () => Option.none(),
    MatchedTo: ({ storedPatients }) =>
      gradeOfPatientMatchBetween(queryResource, storedPatients, stored),
    OneOfSeveral: () => Option.some<MatchGrade.Type>('possible'),
  })

/**
 * The matches of `query` by identifier: every stored resource that answers
 * to an identifier of it, each once, with what it is a match of it on
 * (`MatchBasis.ByIdentifier`). They are `candidatesCarryingIdentifier`,
 * those carrying one of its identifiers, in the order given; then
 * `storedUnderDerivedId`, the one under the id derived from its identifier
 * (`localResourceId`), when it is none of those (`sameStoredResource`).
 *
 * @param storedUnderDerivedId - `None` when the caller read nothing under
 *   a derived id, or nothing is stored there
 * @param patientOfQuery - What the caller knows of the patient `query`'s
 *   resource names, by which each match's patient is compared with the
 *   query's ({@link gradeOfPatientMatchKnowing})
 *
 * @remarks
 * Each basis holds how many stored resources answer, what the names of this
 * one agree with the query's resource on (`HumanNameMatching.agreementBetween`),
 * what says the two are different entities
 * ({@link evidenceOfDifferentEntitiesBetween}), and the grade of the match
 * between their patients ({@link gradeOfPatientMatchKnowing}). A query with no
 * resource has none of the three. The grade those give is
 * `MatchBasis.gradeOf`'s to say, so a rule that lowers the grade of a
 * match by identifier is a fact found here and a line there, never a
 * caller's.
 */
const gradeCandidatesByIdentifier = ({
  query,
  candidatesCarryingIdentifier,
  storedUnderDerivedId,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly candidatesCarryingIdentifier: readonly FhirResourceWithId[]
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly patientOfQuery: PatientOfQuery.Type
}): readonly ResourceMatch.Type[] => {
  const carrying = Array.dedupeWith(candidatesCarryingIdentifier, sameStoredResource)
  const answering = Array.dedupeWith(
    [...carrying, ...Option.toArray(storedUnderDerivedId)],
    sameStoredResource
  )
  return answering.map((stored) => {
    const gradeOfPatientMatch = Option.flatMap(query.resource, (queryResource) =>
      gradeOfPatientMatchKnowing(patientOfQuery, queryResource, stored)
    )
    return {
      resource: stored,
      basis: MatchBasis.ByIdentifier({
        recordsWithIdentifier: answering.length,
        nameAgreement: Option.flatMap(query.resource, (queryResource) =>
          HumanNameMatching.agreementBetween(queryResource, stored)
        ),
        evidenceOfDifferentEntities: Option.flatMap(query.resource, (queryResource) =>
          evidenceOfDifferentEntitiesBetween({
            queryResource,
            stored,
            patientOfQuery,
            gradeOfPatientMatch,
          })
        ),
        gradeOfPatientMatch,
      }),
    }
  })
}

/**
 * The matches of `query`: every stored resource found for it, each once
 * (`sameStoredResource`), best grade first (`MatchGrade.bestFirst`). They
 * are those that answer to an identifier of it
 * ({@link gradeCandidatesByIdentifier}), then those `searchResult` found by
 * name only, on the basis the search gave them. A stored resource
 * that is both, one under the derived id that the search also found by
 * name, is held on what it is a match by identifier on.
 *
 * @param searchResult - What `ResourceMatch.search` found for `query`
 * @param storedUnderDerivedId - As {@link gradeCandidatesByIdentifier}
 *   takes it
 * @param patientOfQuery - As {@link gradeCandidatesByIdentifier} takes it
 */
const gradeCandidates = ({
  query,
  searchResult,
  storedUnderDerivedId,
  patientOfQuery,
}: {
  readonly query: MatchQuery.Type
  readonly searchResult: ResourceMatch.SearchResult
  readonly storedUnderDerivedId: Option.Option<FhirResourceWithId>
  readonly patientOfQuery: PatientOfQuery.Type
}): readonly ResourceMatch.Type[] =>
  pipe(
    [
      ...gradeCandidatesByIdentifier({
        query,
        candidatesCarryingIdentifier:
          ResourceMatch.resourcesFoundExactlyByIdentifierOf(searchResult),
        storedUnderDerivedId,
        patientOfQuery,
      }),
      ...ResourceMatch.fuzzyMatchesOf(searchResult),
    ],
    Array.dedupeWith((kept, later) => sameStoredResource(kept.resource, later.resource)),
    Array.sortWith(ResourceMatch.gradeOf, MatchGrade.bestFirst)
  )

/**
 * Two of a list of items whose resources are a match of each other, in the
 * list's order, and the basis they are one on, the same whichever is read
 * first. Its grade is `MatchBasis.gradeOf`'s to say.
 */
interface MatchingPair<T> {
  readonly pair: readonly [T, T]
  readonly basis: MatchBasis.Type
}

/** The search tokens of the qualified identifiers `resource` carries. */
const identifierTokensOf = (resource: FhirResource): readonly string[] =>
  MatchQuery.qualifiedIdentifiersOf(resource).map(TokenSearchParam.fromQualifiedIdentifier)

/** A resource of a batch, beside the search tokens of its qualified identifiers ({@link identifierTokensOf}). */
interface ResourceWithTokens {
  readonly resource: FhirResource
  readonly identifierTokens: ReadonlySet<string>
}

/** The basis `first` and `second`, two resources of one batch, are a match of each other on ({@link matchingPairsAmong}); `None` when they are none. */
const basisBetween = (
  { resource: first, identifierTokens: firstTokens }: ResourceWithTokens,
  { resource: second, identifierTokens: secondTokens }: ResourceWithTokens
): Option.Option<MatchBasis.Type> => {
  const nameAgreement = HumanNameMatching.mostAgreementBetween(first, second)
  return Array.fromIterable(firstTokens).some((token) => secondTokens.has(token))
    ? Option.some(
        MatchBasis.ByIdentifier({
          recordsWithIdentifier: 1,
          nameAgreement,
          evidenceOfDifferentEntities: EvidenceOfDifferentEntities.betweenResources(first, second),
          gradeOfPatientMatch: Option.none(),
        })
      )
    : Option.map(nameAgreement, (agreement) => MatchBasis.ByNameOnly({ nameAgreement: agreement }))
}

/** What two resources of one batch have to share one of to be a match: an identifier's token or a name comparison key, of one resource type. */
interface ComparisonKey {
  readonly resourceType: FhirResource['resourceType']
  readonly sharedBy: 'identifier' | 'name'
  readonly text: string
}

/** The comparison keys of a resource; none for a type not matched by name, which {@link matchingPairsAmong} does not compare. */
const comparisonKeysOf = ({
  resource,
  identifierTokens,
}: ResourceWithTokens): readonly ComparisonKey[] => {
  const { resourceType } = resource
  return HumanNameMatching.isMatchedResourceType(resourceType)
    ? [
        ...Array.fromIterable(identifierTokens).map((text): ComparisonKey => ({
          resourceType,
          sharedBy: 'identifier',
          text,
        })),
        ...HumanNameMatching.nameComparisonKeysOf(resource).map((text): ComparisonKey => ({
          resourceType,
          sharedBy: 'name',
          text,
        })),
      ]
    : []
}

/** The text a comparison key is held under, which no other key gives. */
const comparisonKeyTextOf = ({ resourceType, sharedBy, text }: ComparisonKey): string =>
  JSON.stringify([resourceType, sharedBy, text])

/**
 * Each two of `items` whose resources are a match of each other, once: the
 * resources of one batch compared with each other as each is with the
 * store's. They come in the order of `items`, by the first of the two and
 * then by the second.
 *
 * Two Patients, or two Practitioners, are a match when:
 *
 * - they share a qualified identifier (`MatchBasis.ByIdentifier`), held with
 *   what their names agree on, what says they are different entities
 *   (`EvidenceOfDifferentEntities.betweenResources`), no patient compared
 *   and `recordsWithIdentifier` 1: the pair is graded alone, since several
 *   accounts of one person are expected in a batch;
 * - else their names agree on something by their type's rule
 *   (`MatchBasis.ByNameOnly`).
 *
 * What their names agree on is the most either way round gives
 * (`HumanNameMatching.mostAgreementBetween`). No other type is compared.
 *
 * @param resourceOf - An item's resource. The pairs hold the items
 *   themselves, so a caller looks nothing up and needs no ids
 *
 * @remarks
 * Only items that share an identifier or a name comparison key
 * (`HumanNameMatching.nameComparisonKeysOf`) are compared, so the cost grows
 * with how many people share one and not with every pair of the batch.
 */
const matchingPairsAmong = <T>(
  items: readonly T[],
  resourceOf: (item: T) => FhirResource
): readonly MatchingPair<T>[] => {
  const compared = items.map((item, position) => {
    const resource = resourceOf(item)
    const withTokens = { resource, identifierTokens: new Set(identifierTokensOf(resource)) }
    return { item, position, ...withTokens, comparisonKeys: comparisonKeysOf(withTokens) }
  })
  type Compared = (typeof compared)[number]
  const comparedByKey = TextKeyedMap.fromGroupedEntries({
    textOf: comparisonKeyTextOf,
    entries: compared.flatMap((each) =>
      each.comparisonKeys.map((comparisonKey) => [comparisonKey, each] as const)
    ),
  })
  /** The items after `first` that share a comparison key with it, each once, in the order of `items`. */
  const laterSharingKeyWith = (first: Compared): readonly Compared[] => {
    const sharing = new Set(
      first.comparisonKeys.flatMap((comparisonKey) =>
        TextKeyedMap.listAt(comparedByKey, comparisonKey)
      )
    )
    return pipe(
      [...sharing],
      Array.filter(({ position }) => position > first.position),
      Array.sortWith(({ position }) => position, Order.number)
    )
  }
  return compared.flatMap((first) =>
    Array.filterMap(laterSharingKeyWith(first), (second) =>
      Option.map(basisBetween(first, second), (basis): MatchingPair<T> => ({
        pair: [first.item, second.item],
        basis,
      }))
    )
  )
}

export { gradeCandidatesByIdentifier, gradeCandidates, matchingPairsAmong }
export type { MatchingPair }
