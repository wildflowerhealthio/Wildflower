/**
 * Same-person questions: the records of an import that may be one person,
 * asked about once for all of them.
 *
 * @packageDocumentation
 */
import {
  EvidenceOfDifferentEntities,
  MatchBasis,
  MatchGrade,
} from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, HashSet, MutableHashMap, Option } from 'effect'

import type * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as Suggestion from './suggestion.ts'

/**
 * A record of a question, and why it is in it: `matches`, its matches with
 * the question's other records, best grade first, then in merge order. The
 * first says why it is listed.
 *
 * @remarks
 * A match between two records that each have a server match is not among
 * them: neither waits for the question.
 */
interface RecordAskedAbout {
  readonly entry: PlanEntry.Type
  readonly matches: Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord>
}

/** The records of one question, in merge order. */
type RecordsAskedAbout = Arr.NonEmptyReadonlyArray<RecordAskedAbout>

/**
 * Whether several records of an import are one person, or one doctor.
 *
 * - `records`: the records that match each other, straight or through
 *   others, in merge order. At least one is suggested by the question
 *   (`Suggestion.MatchesIncomingRecords`: it has no server match). A record
 *   with a server match is listed when it matches one that has none.
 * - `tickedAtFirst`: those presumed to be one ({@link tickedAtFirstOf}).
 * - `existingRecordsOffered`: the server records that records of the
 *   question go to because they carry the same identifier
 *   (`PlanEntry.identityMatchesThatMayBeItsOwnOf`), each once. Such a record
 *   is in no combination, so another record of the question that is the same
 *   person joins it in its server record.
 *
 * @remarks
 * Which records it holds and why is read off the plan's suggestions, which
 * no choice changes, so a question keeps its records once it is answered.
 * Nothing holds an answer: it is the choices the records have
 * ({@link stillUndecidedOf}).
 */
interface Type {
  readonly records: RecordsAskedAbout
  readonly tickedAtFirst: readonly RecordKey.Type[]
  readonly existingRecordsOffered: readonly FhirResourceWithId[]
}

/** The key of the record `asked` holds. */
const keyOfAsked = ({ entry }: RecordAskedAbout): RecordKey.Type => RecordKeyed.keyOf(entry)

/**
 * `records` in the groups their linking matches tie them in, straight or
 * through others, each record in one group: the groups in the order of their
 * first records, each group's records in the order of `records`.
 *
 * @param linkingMatchesOf - The matches that tie a record to another, each
 *   linking the other back to it; one with a record that is none of
 *   `records` ties nothing
 */
const linkedGroupsOf = (
  records: readonly RecordAskedAbout[],
  linkingMatchesOf: (
    record: RecordAskedAbout
  ) => readonly RecordWithMatches.MatchWithIncomingRecord[]
): readonly RecordsAskedAbout[] => {
  const recordByKey = HashMap.fromIterable(
    records.map((record) => [keyOfAsked(record), record] as const)
  )
  const firstOfGroupByKey = MutableHashMap.empty<RecordKey.Type, RecordAskedAbout>()
  for (const firstOfGroup of records) {
    const toVisit = [firstOfGroup]
    for (let record = toVisit.pop(); record !== undefined; record = toVisit.pop()) {
      if (!MutableHashMap.has(firstOfGroupByKey, keyOfAsked(record))) {
        MutableHashMap.set(firstOfGroupByKey, keyOfAsked(record), firstOfGroup)
        toVisit.push(
          ...Arr.filterMap(linkingMatchesOf(record), ({ incomingRecord }) =>
            HashMap.get(recordByKey, incomingRecord)
          )
        )
      }
    }
  }
  return groupInOrder(records, (record) =>
    Option.map(MutableHashMap.get(firstOfGroupByKey, keyOfAsked(record)), keyOfAsked)
  ).map(({ items }) => items)
}

/** The records of the import `entry`'s record is asked about with; none when its suggestion is for another reason. */
const matchesWaitedOnBy = (
  entry: PlanEntry.Type
): readonly RecordWithMatches.MatchWithIncomingRecord[] =>
  Suggestion.matchesWithIncomingRecordsOf(entry.suggestion.reason)

/** The grade of a match with another record of the import. */
const gradeOfMatch = ({ basis }: RecordWithMatches.MatchWithIncomingRecord): MatchGrade.Type =>
  MatchBasis.gradeOf(basis)

/**
 * Under the key of each record of `entries` that waits on no question but
 * matches one that does, its matches with those that do, on the same bases,
 * best grade first, then in the order of `entries`.
 */
const matchesOfRecordsNotWaiting = (
  entries: readonly PlanEntry.Type[]
): HashMap.HashMap<
  RecordKey.Type,
  Arr.NonEmptyReadonlyArray<RecordWithMatches.MatchWithIncomingRecord>
> => {
  const waiting = HashSet.fromIterable(
    entries.filter((entry) => matchesWaitedOnBy(entry).length > 0).map(RecordKeyed.keyOf)
  )
  const matchesReadFromTheOtherSide = entries.flatMap((entry) =>
    matchesWaitedOnBy(entry)
      .filter(({ incomingRecord }) => !HashSet.has(waiting, incomingRecord))
      .map(({ incomingRecord, basis }) => ({
        notWaiting: incomingRecord,
        match: { incomingRecord: RecordKeyed.keyOf(entry), basis },
      }))
  )
  return HashMap.fromIterable(
    groupInOrder(matchesReadFromTheOtherSide, ({ notWaiting }) => notWaiting).map(
      ({ key, items }) =>
        [
          key,
          Arr.sortWith(
            Arr.map(items, ({ match }) => match),
            gradeOfMatch,
            MatchGrade.bestFirst
          ),
        ] as const
    )
  )
}

/** Every record of `plan` a question asks about, in merge order, each beside its matches with the others ({@link RecordAskedAbout}). */
const everyRecordAskedAbout = (plan: ImportPlan.Type): readonly RecordAskedAbout[] => {
  const entries = IncomingRecord.inMergeOrder(plan.entries)
  const notWaiting = matchesOfRecordsNotWaiting(entries)
  return Arr.filterMap(entries, (entry) => {
    const waitedOn = matchesWaitedOnBy(entry)
    return Option.map(
      Arr.isNonEmptyReadonlyArray(waitedOn)
        ? Option.some(waitedOn)
        : HashMap.get(notWaiting, RecordKeyed.keyOf(entry)),
      (matches) => ({ entry, matches })
    )
  })
}

/** The records of each question of `plan`: those that match each other, straight or through others, in merge order. */
const recordsAskedAboutTogether = (plan: ImportPlan.Type): readonly RecordsAskedAbout[] =>
  linkedGroupsOf(everyRecordAskedAbout(plan), ({ matches }) => matches)

/**
 * The matches of `record` presumed to be with the same person: those graded
 * so (`MatchGrade.isPresumedMatch`), and every match of a Practitioner.
 *
 * @remarks
 * Among the doctors of one person's records, a family name in common is most
 * likely one doctor: "Dr. Smith", "J. Smith" and "John Smith". That is this
 * question's reading of the match and not its grade, which stays `possible`
 * here and against the server. Two with different first names, "Anna Lee"
 * and "Ben Lee", are no match.
 */
const presumedMatchesOf = ({
  entry,
  matches,
}: RecordAskedAbout): readonly RecordWithMatches.MatchWithIncomingRecord[] =>
  IncomingResource.resourceTypeOf(entry) === 'Practitioner'
    ? matches
    : matches.filter((match) => MatchGrade.isPresumedMatch(gradeOfMatch(match)))

/** Two records that are evidently different entities, in merge order, and what says so. */
interface TwoAtOdds {
  readonly record: RecordAskedAbout
  readonly other: RecordAskedAbout
  readonly evidence: EvidenceOfDifferentEntities.Type
}

/** The first two of `records` that are evidently different entities, by what their files say of them (`EvidenceOfDifferentEntities.betweenResources`); `None` when no two are. */
const firstTwoAtOdds = (records: RecordsAskedAbout): Option.Option<TwoAtOdds> =>
  Arr.findFirst(records, (record, index) =>
    Arr.findFirst(records.slice(index + 1), (other) =>
      Option.map(
        EvidenceOfDifferentEntities.betweenResources(
          IncomingResource.resourceOf(record.entry),
          IncomingResource.resourceOf(other.entry)
        ),
        (evidence): TwoAtOdds => ({ record, other, evidence })
      )
    )
  )

/**
 * Who the records of a question are presumed to be, before anyone says:
 * which of them presumed matches tie to each other
 * ({@link presumedMatchesOf}), straight or through others, each group in
 * merge order.
 *
 * - `NoTwoTheSame`: no two are tied.
 * - `OnePerson`: one group is, `records`, which are ticked at first.
 * - `OnePersonButAtOdds`: one group is, but two of it are evidently
 *   different entities, whatever number they share: `atOdds` are the first
 *   two that are.
 * - `SeveralPeople`: several `groups` are, each a person that may be
 *   another's. Which of them the question is about is the reviewer's to say,
 *   and no order of the files says it.
 */
type Presumption = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NoTwoTheSame: Record<never, never>
  OnePerson: { readonly records: RecordsAskedAbout }
  OnePersonButAtOdds: { readonly records: RecordsAskedAbout; readonly atOdds: TwoAtOdds }
  SeveralPeople: { readonly groups: Arr.NonEmptyReadonlyArray<RecordsAskedAbout> }
}>

const Presumption = Data.taggedEnum<Presumption>()

/**
 * Who `records` are presumed to be ({@link Presumption}): why those ticked
 * at first are, and when none is, why not.
 *
 * @param records - As {@link tickedAtFirstOf} takes them
 *
 * @remarks
 * A record that goes to a server record
 * (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`) can be in no combination, so
 * it is in no group and ties no others.
 */
const presumptionOf = (records: readonly RecordAskedAbout[]): Presumption => {
  const groups = linkedGroupsOf(
    records.filter(({ entry }) => !PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)),
    presumedMatchesOf
  ).filter((group) => group.length > 1)
  if (!Arr.isNonEmptyReadonlyArray(groups)) return Presumption.NoTwoTheSame()

  return Option.match(onlyElement(groups), {
    onNone: () => Presumption.SeveralPeople({ groups }),
    onSome: (onlyGroup) =>
      Option.match(firstTwoAtOdds(onlyGroup), {
        onNone: () => Presumption.OnePerson({ records: onlyGroup }),
        onSome: (atOdds) => Presumption.OnePersonButAtOdds({ records: onlyGroup, atOdds }),
      }),
  })
}

/**
 * The records of `records` ticked when they are first asked about: those
 * presumed to be one person ({@link presumptionOf}, `OnePerson`), in merge
 * order. None otherwise.
 *
 * @param records - Records of one question: all of them, or those of them
 *   that are still asked about, whose matches with the rest then count for
 *   nothing
 */
const tickedAtFirstOf = (records: readonly RecordAskedAbout[]): readonly RecordKey.Type[] =>
  Presumption.$match(presumptionOf(records), {
    NoTwoTheSame: () => [],
    OnePerson: ({ records: onePerson }) => onePerson.map(keyOfAsked),
    OnePersonButAtOdds: () => [],
    SeveralPeople: () => [],
  })

/** The server records those of `records` with an identity match that may be their own go to, each once (`sameStoredResource`), in merge order. */
const existingRecordsOfferedFor = (records: RecordsAskedAbout): readonly FhirResourceWithId[] =>
  Arr.dedupeWith(
    records.flatMap(({ entry }) =>
      PlanEntry.identityMatchesThatMayBeItsOwnOf(entry).map(({ resource }) => resource)
    ),
    sameStoredResource
  )

/**
 * The questions of `plan`, in the merge order of their first records. Each
 * record is in one at most.
 */
const questionsOf = (plan: ImportPlan.Type): readonly Type[] =>
  recordsAskedAboutTogether(plan).map((records) => ({
    records,
    tickedAtFirst: tickedAtFirstOf(records),
    existingRecordsOffered: existingRecordsOfferedFor(records),
  }))

/** The question of `plan` the record under `key` is in, if any. */
const questionAskingAbout = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<Type> =>
  Arr.findFirst(questionsOf(plan), ({ records }) =>
    records.some(({ entry }) => RecordKeyed.sameKey(entry, key))
  )

/** Whether `entry`'s record waits for the answer of its question: it is suggested by one (`Suggestion.MatchesIncomingRecords`), and has no choice yet. */
const isStillUndecided = (entry: PlanEntry.Type): boolean =>
  matchesWaitedOnBy(entry).length > 0 && RecordReviewed.isUndecided(entry)

/**
 * The records of `question` that wait for its answer in `plan`, in merge
 * order ({@link isStillUndecided}). The question is open while there is one.
 * A record listed with an uncertain server match is not among them: it is
 * asked about on its own.
 */
const stillUndecidedOf = (plan: ImportPlan.Type, question: Type): readonly PlanEntry.Type[] => {
  const keysOfQuestion = HashSet.fromIterable(question.records.map(keyOfAsked))
  return IncomingRecord.inMergeOrder(
    plan.entries.filter(
      (entry) => HashSet.has(keysOfQuestion, RecordKeyed.keyOf(entry)) && isStillUndecided(entry)
    )
  )
}

/**
 * The keys of the records of `question` that combining those under `ticked`
 * also answers for, as saved as new: each one still undecided
 * ({@link stillUndecidedOf}) that was left unticked and matches no other left
 * so. The reviewer saw it beside the ticked ones and left it out. Two left
 * unticked that match each other may still be one person, so they stay
 * undecided and are asked about alone.
 */
const savedAsNewBesideTicked = (
  plan: ImportPlan.Type,
  question: Type,
  ticked: readonly RecordKey.Type[]
): readonly RecordKey.Type[] => {
  const tickedKeys = HashSet.fromIterable(ticked)
  const leftUnticked = stillUndecidedOf(plan, question).filter(
    (entry) => !HashSet.has(tickedKeys, RecordKeyed.keyOf(entry))
  )
  const keysLeftUnticked = HashSet.fromIterable(leftUnticked.map(RecordKeyed.keyOf))
  return leftUnticked
    .filter(
      (entry) =>
        !matchesWaitedOnBy(entry).some(({ incomingRecord }) =>
          HashSet.has(keysLeftUnticked, incomingRecord)
        )
    )
    .map(RecordKeyed.keyOf)
}

/**
 * Under the key of each record of `plan` that waits for the answer of its
 * question, the key of the first of that question that does, in merge order:
 * the one that stands for them all where decisions are counted
 * (`ImportPlan.keysToDecide`).
 */
const firstStillUndecidedByKey = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, RecordKey.Type> =>
  HashMap.fromIterable(
    recordsAskedAboutTogether(plan).flatMap((records) => {
      const keysStillUndecided = records
        .filter(({ entry }) => isStillUndecided(entry))
        .map(keyOfAsked)
      return keysStillUndecided.map((key) => [key, keysStillUndecided[0] ?? key] as const)
    })
  )

export {
  firstStillUndecidedByKey,
  isStillUndecided,
  Presumption,
  presumptionOf,
  questionAskingAbout,
  questionsOf,
  savedAsNewBesideTicked,
  stillUndecidedOf,
  tickedAtFirstOf,
}
export type { RecordAskedAbout, TwoAtOdds, Type }
