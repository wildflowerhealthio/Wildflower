/**
 * Incoming people: the Patients and Practitioners of an import, held so that
 * each is graded against the others it could match and no more.
 *
 * @packageDocumentation
 */
import { MatchGrade, MatchQuery, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
} from '@wildflowerhealthio/fhir-r4/resources'
import { onlyElement, TextKeyedMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, identity, Option, Order } from 'effect'

import {
  type IncomingMatch,
  IncomingRecord,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordWithCandidates,
  type Suggestion,
} from '../../domain/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'

/** One Patient or Practitioner of the import. */
interface Person {
  readonly key: RecordKey.Type
  readonly resource: FhirResource
  /** Where its record comes in merge order (`IncomingRecord.mergeOrder`). */
  readonly mergePosition: number
  /** Whether it has an identity match on the server, which is where it goes. */
  readonly hasIdentityMatch: boolean
  /** The server record it goes into: its one identity match, when the two are not born on different days. */
  readonly serverRecord: Option.Option<FhirResourceWithId>
  /** What it shares with every person that carries one of its identifiers (`LogicalReference.key`). */
  readonly identifierKeys: readonly string[]
  /** What it shares with every person its name can match (`ResourceMatch.gradingKeysOf`). */
  readonly gradingKeys: readonly string[]
}

/** The people under each of the texts they are looked up by. */
type PeopleByText = TextKeyedMap.Type<string, Arr.NonEmptyReadonlyArray<Person>>

/**
 * The people of an import, by key, by each identifier they carry and by
 * what their names are graded under.
 */
interface Type {
  readonly personByKey: HashMap.HashMap<RecordKey.Type, Person>
  readonly peopleByIdentifier: PeopleByText
  readonly peopleByGradingKey: PeopleByText
}

/** The {@link Person} `recordWithCandidates` is of, at `mergePosition`. */
const personOf = (
  recordWithCandidates: RecordWithCandidates.Type,
  mergePosition: number
): Person => {
  const resource = IncomingResource.resourceOf(recordWithCandidates)
  const identityMatches = RecordWithCandidates.identityMatchesOf(recordWithCandidates)
  return {
    key: RecordKeyed.keyOf(recordWithCandidates),
    resource,
    mergePosition,
    hasIdentityMatch: identityMatches.length > 0,
    serverRecord: Option.filter(
      onlyElement(identityMatches),
      (serverRecord) => !MatchGrade.areBornOnDifferentDays(resource, serverRecord)
    ),
    identifierKeys: MatchQuery.qualifiedIdentifiersOf(resource).map((identifier) =>
      LogicalReference.key(LogicalReference.make(resource.resourceType, identifier))
    ),
    gradingKeys: ResourceMatch.gradingKeysOf(resource),
  }
}

/** `people` under each of the texts `textsOf` gives for them, in the order given. */
const byEachText = (
  people: readonly Person[],
  textsOf: (person: Person) => readonly string[]
): PeopleByText =>
  TextKeyedMap.fromGroupedEntries({
    textOf: identity<string>,
    entries: people.flatMap((person) =>
      Arr.dedupe(textsOf(person)).map((text) => [text, person] as const)
    ),
  })

/** The people among `recordsWithCandidates`: the records of a type matched by name (`ResourceMatch.isMatchedByName`). */
const make = (recordsWithCandidates: RecordsWithCandidates.Type): Type => {
  const people = IncomingRecord.inMergeOrder(recordsWithCandidates)
    .filter((record) => ResourceMatch.isMatchedByName(IncomingResource.resourceOf(record)))
    .map(personOf)
  return {
    personByKey: HashMap.fromIterable(people.map((person) => [person.key, person] as const)),
    peopleByIdentifier: byEachText(people, ({ identifierKeys }) => identifierKeys),
    peopleByGradingKey: byEachText(people, ({ gradingKeys }) => gradingKeys),
  }
}

/** The people under any of `texts`, each once. */
const peopleUnder = (peopleByText: PeopleByText, texts: readonly string[]): ReadonlySet<Person> =>
  new Set(texts.flatMap((text) => TextKeyedMap.listAt(peopleByText, text)))

/**
 * Everyone who shares an identifier with one of `found`, or with someone who
 * does, `found` included. So who is among them never depends on the order the
 * records come in.
 */
const withIdentifierSharers = (
  incomingPeople: Type,
  found: ReadonlySet<Person>
): ReadonlySet<Person> => {
  const sharers = peopleUnder(
    incomingPeople.peopleByIdentifier,
    Arr.dedupe([...found].flatMap(({ identifierKeys }) => identifierKeys))
  )
  const reached = new Set([...found, ...sharers])
  return reached.size === found.size ? found : withIdentifierSharers(incomingPeople, reached)
}

/** What is known of `person` that can state a birth date: its own resource, and the server record it goes into. */
const accountsOf = ({ resource, serverRecord }: Person): readonly FhirResource[] => [
  resource,
  ...Option.toArray(serverRecord),
]

/** Whether any account of one of the two states another birth date than any of the other's. */
const areBornOnDifferentDays = (first: Person, second: Person): boolean =>
  accountsOf(first).some((account) =>
    accountsOf(second).some((other) => MatchGrade.areBornOnDifferentDays(account, other))
  )

/** Whether two of `people`, who share identifiers, are born on different days. */
const areSeveralPeople = (people: readonly Person[]): boolean => {
  const accounts = people.flatMap(accountsOf)
  const dated = accounts.find(
    (account) => account.resourceType === 'Patient' && account.birthDate !== null
  )
  return (
    dated !== undefined &&
    accounts.some((account) => MatchGrade.areBornOnDifferentDays(dated, account))
  )
}

/** What the people of the import say of one of them. */
interface Matches {
  /** The others it matches, in merge order. */
  readonly incomingMatches: readonly IncomingMatch.Type[]
  /**
   * What tells it apart from those it shares an identifier with: birth dates
   * known of any two of them that differ, else one of them with no name in
   * common with it (`MatchGrade.namesAgree`). `None` when nothing does, or
   * when it matches none of them.
   */
  readonly toldApartFromSharersBy: Option.Option<Suggestion.ToldApartBy>
}

/** No matches. */
const NO_MATCHES: Matches = { incomingMatches: [], toldApartFromSharersBy: Option.none() }

/**
 * The other people of the import the record under `key` matches: those ahead
 * of it in merge order, and those with one identity match on the server,
 * wherever they are, each at its grade (`IncomingMatch.Type`). None for a
 * record that is no person's, and for one with an identity match of its own,
 * which goes there.
 *
 * @remarks
 * Of two people who match, the one that comes later matches the other, so
 * each pair is asked about once, whichever comes first. Two born on
 * different days never match by name, the server record either goes into
 * counted with it. Two who share an identifier are a certain match, but a
 * possible one when they have no name in common.
 */
const matchesOf = (incomingPeople: Type, key: RecordKey.Type): Matches => {
  const person = Option.filter(
    HashMap.get(incomingPeople.personByKey, key),
    ({ hasIdentityMatch }) => !hasIdentityMatch
  )
  if (Option.isNone(person)) return NO_MATCHES
  const isOffered = ({ mergePosition, serverRecord }: Person): boolean =>
    mergePosition < person.value.mergePosition || Option.isSome(serverRecord)
  const sharers = withIdentifierSharers(incomingPeople, new Set([person.value]))
  const alike = peopleUnder(incomingPeople.peopleByGradingKey, person.value.gradingKeys)
  const nameGradeOf = (other: Person): Option.Option<MatchGrade.Type> =>
    areBornOnDifferentDays(person.value, other)
      ? Option.none()
      : ResourceMatch.nameGradeBetween(person.value.resource, other.resource)
  const isCalledAlike = (other: Person): boolean =>
    MatchGrade.namesAgree(person.value.resource, other.resource)
  const sharerGradeOf = (sharer: Person): MatchGrade.Type =>
    isCalledAlike(sharer) ? 'certain' : 'possible'
  const incomingMatches = Arr.filterMap(
    Arr.sortWith(
      [...new Set([...sharers, ...alike])].filter(
        (other) => other !== person.value && isOffered(other)
      ),
      ({ mergePosition }) => mergePosition,
      Order.number
    ),
    (other): Option.Option<IncomingMatch.Type> =>
      Option.map(
        sharers.has(other) ? Option.some(sharerGradeOf(other)) : nameGradeOf(other),
        (grade) => ({
          key: other.key,
          grade,
        })
      )
  )
  const others = [...sharers].filter((other) => other !== person.value)
  const toldApartBy = (): Option.Option<Suggestion.ToldApartBy> => {
    if (areSeveralPeople([...sharers])) return Option.some('birth date')
    return others.every(isCalledAlike) ? Option.none() : Option.some('name')
  }
  return {
    incomingMatches,
    toldApartFromSharersBy: others.some(isOffered) ? toldApartBy() : Option.none(),
  }
}

/** The server record the person under `key` goes into; `None` when it has none, or is no person of the import. */
const serverRecordOf = (
  incomingPeople: Type,
  key: RecordKey.Type
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(HashMap.get(incomingPeople.personByKey, key), ({ serverRecord }) => serverRecord)

export { make, matchesOf, serverRecordOf }
export type { Matches, Type }
