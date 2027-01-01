/**
 * Why listed: the strongest reasons a record of a same-person question is
 * one person with the others, or is not.
 *
 * @packageDocumentation
 */
import { HealthCardIdentifier } from '@wildflowerhealthio/fhir-ca-infoway'
import {
  EvidenceOfDifferentEntities,
  MatchBasis,
  MatchQuery,
} from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResource, TokenSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import {
  IncomingResource,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  type SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'

import {
  differentBirthDateText,
  sameIdentifierText,
  type SharedIdentifierName,
} from '../../wording/same-person-question-text.ts'
import { nameOnCardAmong, type ReviewForNames } from './names-on-card.ts'

/** The naming systems of a health card number, one for each province. */
const HEALTH_CARD_NUMBER_SYSTEMS: ReadonlySet<string> = new Set(
  Object.values(HealthCardIdentifier.HealthCardNumberSystem).map((system) => new URL(system).href)
)

/** What an identifier `first` and `second` share is called: a health card number when one of them is, else an identifier. */
const sharedIdentifierNameOf = (
  first: FhirResource,
  second: FhirResource
): SharedIdentifierName => {
  const tokensOfSecond = new Set(
    MatchQuery.qualifiedIdentifiersOf(second).map(TokenSearchParam.fromQualifiedIdentifier)
  )
  return MatchQuery.qualifiedIdentifiersOf(first).some(
    (identifier) =>
      HEALTH_CARD_NUMBER_SYSTEMS.has(identifier.system.href) &&
      tokensOfSecond.has(TokenSearchParam.fromQualifiedIdentifier(identifier))
  )
    ? 'health card number'
    : 'identifier'
}

/** Whether `first` and `second`, as their files state them, are born on different days. */
const areBornApart = (first: PlanEntry.Type, second: PlanEntry.Type): boolean =>
  Option.exists(
    EvidenceOfDifferentEntities.betweenResources(
      IncomingResource.resourceOf(first),
      IncomingResource.resourceOf(second)
    ),
    EvidenceOfDifferentEntities.$is('BirthDatesAtOdds')
  )

const isAmong = (keys: readonly RecordKey.Type[], entry: PlanEntry.Type): boolean =>
  keys.some((key) => RecordKeyed.sameKey(key, entry))

/**
 * The strongest reasons the card gives under `entry`, one of `entries`, the
 * records `question` asks about:
 *
 * - the records that share an identifier with it, by what the identifier is
 *   called ({@link sharedIdentifierNameOf});
 * - the records it has another birth date from, said only of a record not
 *   presumed one person with others: of those presumed so, or of every
 *   other when none is. So one record at odds with three says it once.
 *
 * None for one that matches by name alone: the names and birth dates listed
 * say that.
 */
const whyListedOf = (
  review: ReviewForNames,
  { matchingPairs, presumedOnePerson }: SamePersonQuestion.Type,
  entries: readonly PlanEntry.Type[],
  entry: PlanEntry.Type
): readonly string[] => {
  const nameOf = nameOnCardAmong(review, entries)
  const keysSharingAnIdentifier = matchingPairs
    .filter(({ pair, basis }) => MatchBasis.$is('ByIdentifier')(basis) && isAmong(pair, entry))
    .flatMap(({ pair }) => pair)
  const sharing = entries.filter(
    (other) => other !== entry && isAmong(keysSharingAnIdentifier, other)
  )
  const sharedByName = Object.entries(
    Arr.groupBy(sharing, (other) =>
      sharedIdentifierNameOf(IncomingResource.resourceOf(entry), IncomingResource.resourceOf(other))
    )
  )
  const comparedWith =
    presumedOnePerson.length === 0
      ? entries
      : entries.filter((other) => isAmong(presumedOnePerson, other))
  const bornApart = isAmong(presumedOnePerson, entry)
    ? []
    : comparedWith.filter((other) => areBornApart(entry, other))
  return [
    ...sharedByName.map(([identifierName, others]) =>
      sameIdentifierText(
        identifierName === 'health card number' ? identifierName : 'identifier',
        Arr.map(others, nameOf)
      )
    ),
    ...(Arr.isNonEmptyReadonlyArray(bornApart)
      ? [differentBirthDateText(Arr.map(bornApart, nameOf))]
      : []),
  ]
}

export { whyListedOf }
