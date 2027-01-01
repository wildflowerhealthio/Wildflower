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
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Graph, HashSet, Option, Order, pipe } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as FileSetMember from '../records/file-set-member.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import * as RecordReferences from '../records/record-references.ts'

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
  /** Those presumed to be one person before anyone answers ({@link presumedOnePersonAmong}), in merge order; none when that is not clear. */
  readonly tickedAtFirst: readonly RecordKey.Type[]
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
 * Lee" are no match at all.
 */
const isPresumedOnePerson = ({
  pair: [first],
  basis,
}: MatchingPair<IncomingRecord.Type>): boolean =>
  IncomingResource.resourceTypeOf(first) === 'Practitioner' ||
  MatchGrade.isPresumedMatch(MatchBasis.gradeOf(basis))

/** Whether any two of `records` are evidently different people (`EvidenceOfDifferentEntities.betweenResources`). */
const areAnyTwoAtOdds = (records: readonly IncomingRecord.Type[]): boolean =>
  records.some((first, index) =>
    records
      .slice(index + 1)
      .some((second) =>
        Option.isSome(
          EvidenceOfDifferentEntities.betweenResources(
            IncomingResource.resourceOf(first),
            IncomingResource.resourceOf(second)
          )
        )
      )
  )

/**
 * Those of `records` presumed to be one person: the records the presumed
 * pairs among `matchingPairs` link ({@link isPresumedOnePerson}). None when
 * they link several groups, since which of those people is meant is the
 * reviewer's to say, and none when two of the group are at odds
 * ({@link areAnyTwoAtOdds}).
 */
const presumedOnePersonAmong = (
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

/** The question about `records`, a group `matchingPairs` links, those of other groups among them. */
const questionAbout = (
  records: readonly IncomingRecord.Type[],
  matchingPairs: readonly MatchingPair<IncomingRecord.Type>[]
): Type => {
  const recordsAskedAbout = new Set(records)
  const pairsAskedAbout = matchingPairs.filter(({ pair: [first] }) => recordsAskedAbout.has(first))
  return {
    recordKeys: records.map(RecordKeyed.keyOf),
    matchingPairs: pairsAskedAbout.map(({ pair: [first, second], basis }) => ({
      pair: [RecordKeyed.keyOf(first), RecordKeyed.keyOf(second)],
      basis,
    })),
    tickedAtFirst: presumedOnePersonAmong(records, pairsAskedAbout).map(RecordKeyed.keyOf),
  }
}

/**
 * The same-person questions of an import, in the merge order of their first
 * records: one for each group of its records that match each other
 * (`matchingPairsAmong`), straight or through others. A record is in one
 * question at most.
 *
 * - A group is asked about only when the server may hold none of it: no
 *   record of it has a match there, whatever its grade. Otherwise which
 *   server record each goes into is what is asked, one record at a time.
 * - An implied record nothing references is in no question: it is not
 *   written, so who it is does not matter.
 */
const questionsAmong = (
  recordsWithMatches: readonly RecordWithMatches.Type[],
  recordReferences: RecordReferences.Type
): readonly Type[] => {
  const records = IncomingRecord.inMergeOrder(
    recordsWithMatches.map(({ record }) => record)
  ).filter(
    (record) =>
      !FileSetMember.isImplied(record) ||
      RecordReferences.isReferenced(recordReferences, RecordKeyed.keyOf(record))
  )
  const keysTheServerMayHold = HashSet.fromIterable(
    recordsWithMatches
      .filter(({ matches }) => Arr.isNonEmptyReadonlyArray(matches))
      .map(RecordKeyed.keyOf)
  )
  const matchingPairs = matchingPairsAmong(records)
  return groupsLinkedBy(records, matchingPairs)
    .filter(
      (group) =>
        group.length > 1 &&
        !group.some((record) => HashSet.has(keysTheServerMayHold, RecordKeyed.keyOf(record)))
    )
    .map((group) => questionAbout(group, matchingPairs))
}

export { questionsAmong }
export type { Type }
