/**
 * Same-person questions: the Patients, or the Practitioners, of an import
 * that may be one person, asked about together.
 *
 * @packageDocumentation
 */
import {
  EvidenceOfDifferentEntities,
  MatchBasis,
  MatchGrade,
  type MatchingPair,
  matchingPairsAmong,
} from '@wildflowerhealthio/fhir-r4/clients'
import { HumanName } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  type FhirResourceWithoutId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Graph, HashMap, Option, Order, pipe } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as RecordReferences from '../records/record-references.ts'

/*
 * SKETCH (#2254): a question the reviewer starts, and several people in one answer.
 *
 * New names:
 * - `StartedBy`: who put a question in the plan. It is not a grade and says
 *   nothing of how alike the records are.
 * - `people` (on `Answer`): the groups the reviewer made, each two or more
 *   records that are one person. It is not `onePerson` renamed: several
 *   groups can stand in one answer.
 *
 *   type StartedBy = 'Importer' | 'Reviewer'
 *
 *   interface Type {
 *     readonly recordKeys: readonly RecordKey.Type[]
 *     readonly matchingPairs: readonly MatchingPair<RecordKey.Type>[] // none for a reviewer's question
 *     readonly presumedOnePerson: readonly RecordKey.Type[]          // none for a reviewer's question
 *     readonly startedBy: StartedBy
 *   }
 *
 *   interface Answer {
 *     readonly people: readonly Arr.NonEmptyReadonlyArray<RecordKey.Type>[] // disjoint; a record in none is its own person
 *     readonly editsOfCombined: HashMap.HashMap<RecordKey.Type, FhirResource> // by the first key of a group
 *   }
 *
 *   // The question the reviewer starts about `recordKeys`; `None` when they are not
 *   // two or more Patients, or two or more Practitioners, of the plan with no
 *   // server match, or when any is already asked about (then it joins that question).
 *   const startedByReviewer: (plan: ImportPlan.Type, recordKeys: readonly RecordKey.Type[]) => Option.Option<Type>
 *
 * Invariants: a record is in one question at most, whoever started it. A
 * reviewer's question is answered, stored, confirmed and carried over as an
 * asked one is. It is dropped on a read again, as every answer is. Records
 * at odds (names, birth dates) are never refused, only said on the card.
 *
 * What could change independently: who may start a question (this file),
 * how many people an answer holds (`Answer`), where the page offers it
 * (importer-react, one control on a Patient or Practitioner row).
 */

/**
 * One question: which of these records are one person?
 *
 * @remarks
 * It is read off the records and what the server holds, so no choice
 * changes it.
 */
interface Type {
  /** The records asked about, two or more, in merge order (`IncomingRecord.inMergeOrder`). */
  readonly recordKeys: readonly RecordKey.Type[]
  /** Each two of them that match, and on what: why they are asked about. */
  readonly matchingPairs: readonly MatchingPair<RecordKey.Type>[]
  /** Those presumed to be one person before anyone answers ({@link recordsPresumedOnePerson}), in merge order, who start ticked; none when that is not clear. */
  readonly presumedOnePerson: readonly RecordKey.Type[]
}

/**
 * `records` in groups: two that `matchingPairs` pairs are in one group, and
 * so are two paired only through others. A record in no pair is a group of
 * its own. Groups and their records keep the order of `records`.
 *
 * @param matchingPairs - Pairs of `records` alone
 */
const groupsLinkedBy = (
  records: readonly IncomingRecord.Type[],
  matchingPairs: readonly MatchingPair<IncomingRecord.Type>[]
): readonly (readonly IncomingRecord.Type[])[] => {
  const graph = Graph.undirected<IncomingRecord.Type, MatchBasis.Type>((mutable) => {
    const nodeByRecord = new Map(records.map((record) => [record, Graph.addNode(mutable, record)]))
    const nodeOf = (record: IncomingRecord.Type): Graph.NodeIndex =>
      Option.getOrThrow(Option.fromNullable(nodeByRecord.get(record)))
    for (const { pair, basis } of matchingPairs) {
      const [first, second] = pair
      Graph.addEdge(mutable, nodeOf(first), nodeOf(second), basis)
    }
  })
  return Graph.connectedComponents(graph).map((nodes) =>
    pipe(
      Arr.sort(nodes, Order.number),
      Arr.filterMap((node) => Graph.getNode(graph, node))
    )
  )
}

/**
 * Whether a matching pair is presumed to be one person: its grade says so
 * (`MatchGrade.isPresumedMatch`), or it is of two Practitioners.
 *
 * @remarks
 * Among the doctors of one import, a shared family name is most likely one
 * doctor: "Dr. Smith", "J. Smith" and "John Smith". "Anna Lee" and "Ben
 * Lee" match only when they share an identifier, and are then at odds
 * ({@link areAnyTwoAtOdds}).
 */
const isPresumedOnePerson = ({
  pair: [first],
  basis,
}: MatchingPair<IncomingRecord.Type>): boolean =>
  IncomingResource.resourceTypeOf(first) === 'Practitioner' ||
  MatchGrade.isPresumedMatch(MatchBasis.gradeOf(basis))

/**
 * `name` with what its text says and its parts leave out: the family name,
 * given names and suffixes ("Jr") of a name written only as text
 * (`HumanName.partsOf`), and the given names of one that states its family
 * name alone, when its text gives that family name too. Any other as it is.
 */
const withPartsRead = (name: typeof HumanName.Schema.Type): typeof HumanName.Schema.Type =>
  Option.match(HumanName.partsOfText(name.text ?? ''), {
    onNone: () => name,
    onSome: ({ family, given, suffix }) => {
      const isOnlyText = name.family === null && name.given.length === 0
      const isMissingGiven =
        name.given.length === 0 &&
        name.family !== null &&
        HumanName.comparableWordOf(name.family) === HumanName.comparableWordOf(family)
      return isOnlyText || isMissingGiven
        ? { ...name, family, given, suffix: [...name.suffix, ...suffix] }
        : name
    },
  })

/**
 * Whether `record` is of a type a same-person question asks about: a
 * Patient or a Practitioner.
 */
const isOfTypeAskedAbout = (record: IncomingResource.Type): boolean => {
  const resourceType = IncomingResource.resourceTypeOf(record)
  return resourceType === 'Patient' || resourceType === 'Practitioner'
}

/** `resource` with each name of a person in parts ({@link withPartsRead}). */
const withNamesInParts = (resource: FhirResourceWithoutId): FhirResourceWithoutId =>
  resource.resourceType === 'Patient' || resource.resourceType === 'Practitioner'
    ? { ...resource, name: resource.name.map(withPartsRead) }
    : resource

/** The names and birth date `resource` states, as text: what two people are at odds by. */
const namesAndBirthDateTextOf = (resource: FhirResourceWithoutId): string =>
  JSON.stringify([
    'name' in resource ? resource.name : null,
    'birthDate' in resource ? resource.birthDate : null,
  ])

/**
 * Whether any two of `records` could not be one person, by their names and
 * birth dates (`EvidenceOfDifferentEntities.betweenResources`).
 *
 * @remarks
 * A name written only as text is at odds with none there, since which of
 * its words is the family name is a guess. Here the guess is taken
 * ({@link withNamesInParts}): a wrong one leaves a person unticked, and
 * without it two people can start ticked as one.
 *
 * Of the records that state the same names and birth date only the first is
 * compared: many files of one person write them in a few ways.
 */
const areAnyTwoAtOdds = (records: readonly IncomingRecord.Type[]): boolean => {
  const resources = dedupeInOrderBy(
    records.map((record) => withNamesInParts(IncomingResource.resourceOf(record))),
    namesAndBirthDateTextOf
  )
  return resources.some((first, index) =>
    resources
      .slice(index + 1)
      .some((second) => Option.isSome(EvidenceOfDifferentEntities.betweenResources(first, second)))
  )
}

/**
 * Those of `records` presumed to be one person: the records the presumed
 * pairs among `matchingPairs` link ({@link isPresumedOnePerson}). None when
 * they link several groups, since which of those people is meant is the
 * reviewer's to say, and none when two of the group are at odds
 * ({@link areAnyTwoAtOdds}).
 */
const recordsPresumedOnePerson = (
  records: readonly IncomingRecord.Type[],
  matchingPairs: readonly MatchingPair<IncomingRecord.Type>[]
): readonly IncomingRecord.Type[] =>
  pipe(
    groupsLinkedBy(records, matchingPairs.filter(isPresumedOnePerson)),
    Arr.filter((group) => group.length > 1),
    onlyElement,
    Option.filter((group) => !areAnyTwoAtOdds(group)),
    Option.getOrElse(() => [])
  )

/**
 * Records of an import that match each other, straight or through others,
 * two or more, in merge order, and what the server may hold of them.
 */
interface Group {
  readonly records: readonly IncomingRecord.Type[]
  /** Each two of `records` that match, and on what. */
  readonly matchingPairs: readonly MatchingPair<IncomingRecord.Type>[]
  /** Every server record matched to any of `records`, whatever the grade, each once (`sameStoredResource`). */
  readonly existingRecords: readonly FhirResourceWithId[]
}

/**
 * The groups of an import's Patients, and of its Practitioners, that match
 * each other (`matchingPairsAmong`), in the merge order of their first
 * records. A record is in one group at most. An implied record nothing
 * references is in none: it is not written, so who it is does not matter.
 */
const groupsAmong = (
  recordsWithMatches: readonly RecordWithMatches.Type[],
  recordReferences: RecordReferences.Type
): readonly Group[] => {
  const records = IncomingRecord.inMergeOrder(
    recordsWithMatches.map(({ record }) => record)
  ).filter(
    (record) =>
      !FileSetMember.isImplied(record) ||
      RecordReferences.isReferenced(recordReferences, RecordKeyed.keyOf(record))
  )
  const matchesByRecord = new Map(
    recordsWithMatches.map(({ record, matches }) => [record, matches] as const)
  )
  const matchingPairs = matchingPairsAmong(records)
  return groupsLinkedBy(records, matchingPairs)
    .filter((group) => group.length > 1)
    .map((group) => {
      const recordsOfGroup = new Set(group)
      return {
        records: group,
        matchingPairs: matchingPairs.filter(({ pair: [first] }) => recordsOfGroup.has(first)),
        existingRecords: Arr.dedupeWith(
          group.flatMap((record) =>
            (matchesByRecord.get(record) ?? []).map(({ resource }) => resource)
          ),
          sameStoredResource
        ),
      }
    })
}

/**
 * The questions about `groups`: one for each the server may hold none of,
 * no record of it having a match there. Of any other, which server record
 * each goes into is what is asked, one record at a time
 * ({@link existingRecordsOfGroupByKey}).
 */
const questionsAbout = (groups: readonly Group[]): readonly Type[] =>
  groups
    .filter(({ existingRecords }) => Arr.isEmptyReadonlyArray(existingRecords))
    .map(({ records, matchingPairs }) => ({
      recordKeys: records.map(RecordKeyed.keyOf),
      matchingPairs: matchingPairs.map(({ pair: [first, second], basis }) => ({
        pair: [RecordKeyed.keyOf(first), RecordKeyed.keyOf(second)],
        basis,
      })),
      presumedOnePerson: recordsPresumedOnePerson(records, matchingPairs).map(RecordKeyed.keyOf),
    }))

/** Under the key of each record of a group the server may hold any record of, the server records matched to the group. */
const existingRecordsOfGroupByKey = (
  groups: readonly Group[]
): HashMap.HashMap<RecordKey.Type, Arr.NonEmptyReadonlyArray<FhirResourceWithId>> =>
  HashMap.fromIterable(
    groups.flatMap(({ records, existingRecords }) =>
      Arr.isNonEmptyReadonlyArray(existingRecords)
        ? records.map((record) => [RecordKeyed.keyOf(record), existingRecords] as const)
        : []
    )
  )

/** Whether `question` asks about the record under `key`. */
const asksAbout = ({ recordKeys }: Type, key: RecordKey.Type): boolean =>
  recordKeys.some((recordKey) => RecordKeyed.sameKey(recordKey, key))

/**
 * The reviewer's answer: `onePerson`, the ticked records, are one person,
 * and everyone else asked about is a person of their own. One ticked alone
 * says the same as none.
 */
interface Answer {
  readonly onePerson: readonly RecordKey.Type[]
  /** The combined record as the reviewer edited it; `None` while it is as built from `onePerson`. */
  readonly editOfCombined: Option.Option<FhirResource>
}

/** The records `answer` combines into one: `onePerson`, and none when fewer than two are ticked. */
const keysCombinedBy = ({ onePerson }: Answer): readonly RecordKey.Type[] =>
  onePerson.length < 2 ? [] : onePerson

/**
 * A question beside its answer as it stands: `presumedOnePerson` until the
 * reviewer changes a tick. The plan shows what it makes of the records from
 * the start, and nothing is written before the reviewer confirms it
 * (`isConfirmed`). An answer changed after that stays confirmed.
 */
interface QuestionInPlan {
  readonly question: Type
  readonly answer: Answer
  readonly isConfirmed: boolean
}

/** `question` as a plan first holds it: answered as presumed, not confirmed. */
const answeredAsPresumed = (question: Type): QuestionInPlan => ({
  question,
  answer: { onePerson: question.presumedOnePerson, editOfCombined: Option.none() },
  isConfirmed: false,
})

export {
  answeredAsPresumed,
  asksAbout,
  existingRecordsOfGroupByKey,
  groupsAmong,
  isOfTypeAskedAbout,
  keysCombinedBy,
  questionsAbout,
}
export type { Answer, Group, QuestionInPlan, Type }
