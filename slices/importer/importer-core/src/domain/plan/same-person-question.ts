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
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { dedupeInOrderBy, groupInOrder, onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, HashSet, MutableHashMap, Option } from 'effect'

import * as RecordWithMatches from '../candidates/record-with-matches.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as ImportPlan from './import-plan.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'
import * as Suggestion from './suggestion.ts'
import { get, isUndecided, terminalEntryOf } from './terminal-entry.ts'

/**
 * The resource types a same-person question asks about: the people of an
 * import, whose records match one another by name as well as by number.
 */
const RESOURCE_TYPES_ASKED_ABOUT = ['Patient', 'Practitioner'] as const

/**
 * Whether `resource` is of a type a same-person question asks about
 * ({@link RESOURCE_TYPES_ASKED_ABOUT}). Whether someone a file only names
 * is the one another file holds under the same number is then asked, and no
 * rule about files answers it.
 */
const isOfResourceTypeAskedAbout = <TResource extends FhirResource>(
  resource: TResource
): resource is Extract<
  TResource,
  { readonly resourceType: (typeof RESOURCE_TYPES_ASKED_ABOUT)[number] }
> => RESOURCE_TYPES_ASKED_ABOUT.some((resourceType) => resourceType === resource.resourceType)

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
 * - `existingRecordsOffered`: every server record a record of the question
 *   may be, each once, in merge order: each match of one whose server match
 *   is uncertain, and the server record one with the same identifier goes
 *   to (`PlanEntry.identityMatchesThatMayBeItsOwnOf`). Those the card
 *   offers as the choices stand are fewer once a record is decided on its
 *   own card ({@link existingRecordsStillOfferedOf}). The records said to
 *   be one person go into one of those, or are saved as new, which says
 *   they are none of those.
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

/**
 * Whether what becomes of `entry`'s record is its question's answer to say:
 * it is suggested by the question (`Suggestion.MatchesIncomingRecords`), so
 * it has no choice of its own until the question is answered, and no card
 * of its own to change it on. A record listed in a question for a server
 * match of its own is not: its choice is made beside the question.
 */
const isDecidedByAnswer = (entry: PlanEntry.Type): boolean => matchesWaitedOnBy(entry).length > 0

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
  const waiting = HashSet.fromIterable(entries.filter(isDecidedByAnswer).map(RecordKeyed.keyOf))
  const matchesReadFromTheOtherSide = entries.flatMap((entry) =>
    matchesWaitedOnBy(entry)
      .filter(({ incomingRecord }) => !HashSet.has(waiting, incomingRecord))
      .map(({ incomingRecord, basis }) => ({
        ofRecord: incomingRecord,
        match: { incomingRecord: RecordKeyed.keyOf(entry), basis },
      }))
  )
  return RecordWithMatches.byRecordBestGradeFirst(matchesReadFromTheOtherSide)
}

/** Every record of `entriesOfPlan` a question asks about, in merge order, each beside its matches with the others ({@link RecordAskedAbout}). */
const everyRecordAskedAbout = (
  entriesOfPlan: readonly PlanEntry.Type[]
): readonly RecordAskedAbout[] => {
  const entries = IncomingRecord.inMergeOrder(entriesOfPlan)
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
    : matches.filter((match) => MatchGrade.isPresumedMatch(MatchBasis.gradeOf(match.basis)))

/** Two records that are evidently different entities, in merge order, and what says so. */
interface TwoAtOdds {
  readonly record: RecordAskedAbout
  readonly other: RecordAskedAbout
  readonly evidence: EvidenceOfDifferentEntities.Type
}

/**
 * The first two of `records` that are evidently different entities, by what
 * their files say of them (`EvidenceOfDifferentEntities.betweenResources`);
 * `None` when no two are.
 *
 * @remarks
 * That reads their names and birth dates alone, so of the records that state
 * the same ones only the first is compared: many files of one person write
 * her in a few ways.
 */
const firstTwoAtOdds = (records: RecordsAskedAbout): Option.Option<TwoAtOdds> => {
  const asDifferentlyStated = dedupeInOrderBy(records, ({ entry }) => {
    const resource = IncomingResource.resourceOf(entry)
    return isOfResourceTypeAskedAbout(resource)
      ? JSON.stringify([resource.name, resource.birthDate])
      : RecordKeyed.keyOf(entry)
  })
  return Arr.findFirst(asDifferentlyStated, (record, index) =>
    Arr.findFirst(asDifferentlyStated.slice(index + 1), (other) =>
      Option.map(
        EvidenceOfDifferentEntities.betweenResources(
          IncomingResource.resourceOf(record.entry),
          IncomingResource.resourceOf(other.entry)
        ),
        (evidence): TwoAtOdds => ({ record, other, evidence })
      )
    )
  )
}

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

/** Whether the server may hold `entry`'s record, and which of what it holds is not certain (`Suggestion.MatchNotCertain`). */
const hasUncertainServerMatch = ({ suggestion }: PlanEntry.Type): boolean =>
  suggestion.reason._tag === 'MatchNotCertain'

/**
 * The server records `entry`'s record may be, as a question offers them:
 * every match of one whose server match is uncertain
 * ({@link hasUncertainServerMatch}), else those of its identity matches
 * that may be its own (`PlanEntry.identityMatchesThatMayBeItsOwnOf`), where
 * it goes. Best grade first, as its suggestion holds them.
 */
const existingRecordsItMayBe = (entry: PlanEntry.Type): readonly FhirResourceWithId[] =>
  (hasUncertainServerMatch(entry)
    ? PlanEntry.matchesOf(entry)
    : PlanEntry.identityMatchesThatMayBeItsOwnOf(entry)
  ).map(({ resource }) => resource)

/** The server records any of `records` may be ({@link existingRecordsItMayBe}), each once (`sameStoredResource`), in merge order. */
const existingRecordsOfferedFor = (records: RecordsAskedAbout): readonly FhirResourceWithId[] =>
  Arr.dedupeWith(
    records.flatMap(({ entry }) => existingRecordsItMayBe(entry)),
    sameStoredResource
  )

/**
 * The records of one question by their keys, beside what is read off them:
 * everything of a question no choice changes.
 *
 * @remarks
 * Read off the suggestions alone, so a plan finds its groups once
 * (`ImportPlan.make`) and every copy of it holds them.
 */
interface Group extends Pick<Type, 'tickedAtFirst' | 'existingRecordsOffered'> {
  readonly records: Arr.NonEmptyReadonlyArray<{
    readonly key: RecordKey.Type
    readonly matches: RecordAskedAbout['matches']
  }>
}

/** The groups of `entries`, a plan's: those that match each other, straight or through others, in merge order. */
const groupsAmong = (entries: readonly PlanEntry.Type[]): readonly Group[] =>
  linkedGroupsOf(everyRecordAskedAbout(entries), ({ matches }) => matches).map((records) => ({
    records: Arr.map(records, ({ entry, matches }) => ({ key: RecordKeyed.keyOf(entry), matches })),
    tickedAtFirst: tickedAtFirstOf(records),
    existingRecordsOffered: existingRecordsOfferedFor(records),
  }))

/** The entry of each record a question of `plan` asks about, by its key. */
const entriesAskedAbout = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, PlanEntry.Type> => {
  const askedAbout = HashSet.fromIterable(
    plan.samePersonGroups.flatMap(({ records }) => records.map(({ key }) => key))
  )
  return HashSet.size(askedAbout) === 0
    ? HashMap.empty()
    : HashMap.fromIterable(
        plan.entries
          .map((entry) => [RecordKeyed.keyOf(entry), entry] as const)
          .filter(([key]) => HashSet.has(askedAbout, key))
      )
}

/**
 * The questions of `plan`, in the merge order of their first records. Each
 * record is in one at most.
 */
const questionsOf = (plan: ImportPlan.Type): readonly Type[] => {
  const entryByKey = entriesAskedAbout(plan)
  return plan.samePersonGroups.map(({ records, tickedAtFirst, existingRecordsOffered }) => ({
    records: Arr.map(records, ({ key, matches }) => ({
      entry: HashMap.unsafeGet(entryByKey, key),
      matches,
    })),
    tickedAtFirst,
    existingRecordsOffered,
  }))
}

/** The question of `plan` the record under `key` is in, if any. */
const questionAskingAbout = (plan: ImportPlan.Type, key: RecordKey.Type): Option.Option<Type> =>
  Arr.findFirst(questionsOf(plan), ({ records }) =>
    records.some(({ entry }) => RecordKeyed.sameKey(entry, key))
  )

/** Whether `entry`'s record is decided by its question's answer ({@link isDecidedByAnswer}) and has no choice yet. */
const isStillUndecided = (entry: PlanEntry.Type): boolean =>
  isDecidedByAnswer(entry) && RecordReviewed.isUndecided(entry)

/** The keys of the terminal records of `plan` of which some constituent the server may hold ({@link hasUncertainServerMatch}). */
const terminalKeysTheServerMayHold = (plan: ImportPlan.Type): HashSet.HashSet<RecordKey.Type> =>
  HashSet.fromIterable(
    Arr.filterMap(plan.entries.filter(hasUncertainServerMatch), (entry) =>
      terminalKeyOf(plan, entry)
    )
  )

/** The key of the terminal record of `entry`'s in `plan` (`ImportPlan.terminalEntryOf`). */
const terminalKeyOf = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
): Option.Option<RecordKey.Type> => Option.map(terminalEntryOf(plan, entry), RecordKeyed.keyOf)

/**
 * Whether it is asked about which server record `entry`'s is, for all the
 * records it is one with: nothing is decided for it in `plan`, and the
 * server may hold it or one of those.
 */
const isAskedAboutOnServer = (plan: ImportPlan.Type, entry: PlanEntry.Type): boolean =>
  isUndecided(plan, entry) &&
  Option.exists(terminalKeyOf(plan, entry), (key) =>
    HashSet.has(terminalKeysTheServerMayHold(plan), key)
  )

/**
 * Whether each entry of `plan` waits for the answer of the question that
 * suggested it: nothing is decided for its record
 * (`ImportPlan.isUndecided`), a combination it is in included, but for one
 * said to be one person with a record the server may hold
 * ({@link isAskedAboutOnServer}). Which server record they all are is asked
 * then, and who they are is answered.
 */
const waitsForAnswerIn = (plan: ImportPlan.Type): ((entry: PlanEntry.Type) => boolean) => {
  const theServerMayHold = terminalKeysTheServerMayHold(plan)
  return (entry) =>
    isDecidedByAnswer(entry) &&
    isUndecided(plan, entry) &&
    !Option.exists(terminalKeyOf(plan, entry), (key) => HashSet.has(theServerMayHold, key))
}

/**
 * The records of `question` that wait for its answer in `plan`, in merge
 * order ({@link waitsForAnswerIn}): those combined into a record nothing is
 * decided for among them, as when that record is reset. The question is
 * open while there is one. A record listed with an uncertain server match is
 * not among them: it is asked about on its own.
 */
const stillUndecidedOf = (plan: ImportPlan.Type, question: Type): readonly PlanEntry.Type[] => {
  const keysOfQuestion = HashSet.fromIterable(question.records.map(keyOfAsked))
  const waitsForAnswer = waitsForAnswerIn(plan)
  return IncomingRecord.inMergeOrder(
    plan.entries.filter(
      (entry) => HashSet.has(keysOfQuestion, RecordKeyed.keyOf(entry)) && waitsForAnswer(entry)
    )
  )
}

/**
 * The records of `question` that `plan` still asks about, in merge order:
 * those that wait for its answer ({@link stillUndecidedOf}), and those listed
 * beside them with an uncertain server match and no choice yet. Which of
 * them to tick when the question is asked again is
 * {@link tickedAtFirstOf} of these.
 */
const stillAskedAboutOf = (plan: ImportPlan.Type, question: Type): readonly RecordAskedAbout[] => {
  const waiting = HashSet.fromIterable(stillUndecidedOf(plan, question).map(RecordKeyed.keyOf))
  return Arr.filterMap(question.records, ({ entry: entryWhenRead, matches }) =>
    Option.map(
      Option.filter(
        get(plan, RecordKeyed.keyOf(entryWhenRead)),
        (entry) =>
          HashSet.has(waiting, RecordKeyed.keyOf(entry)) ||
          (hasUncertainServerMatch(entry) && RecordReviewed.isUndecided(entry))
      ),
      (entry) => ({ entry, matches })
    )
  )
}

/**
 * The server records `question` offers in `plan` as the choices stand, each
 * once (`sameStoredResource`), in the order of its `existingRecordsOffered`:
 * each a record it still asks about may be ({@link stillAskedAboutOf},
 * {@link existingRecordsItMayBe}), and each a record of it already goes
 * into, by an identity match that may be its own or by a choice made on
 * its own card. A server record goes last when it is none of
 * `existingRecordsOffered`.
 *
 * @remarks
 * A server record only a record decided on its own card may be is not
 * offered: that record was saved as new, or sent elsewhere, so it said it
 * is not that one, and no record still asked about may be it.
 */
const existingRecordsStillOfferedOf = (
  plan: ImportPlan.Type,
  question: Type
): readonly FhirResourceWithId[] => {
  const mayBeStillAsked = stillAskedAboutOf(plan, question).flatMap(({ entry }) =>
    existingRecordsItMayBe(entry)
  )
  const goneInto = Arr.filterMap(question.records, ({ entry }) =>
    terminalEntryOf(plan, entry).pipe(
      Option.flatMap(RecordReviewed.effectiveChoiceOf),
      Option.flatMap(RecordChoice.existingRecordOf)
    )
  )
  const offered = [...mayBeStillAsked, ...goneInto]
  return Arr.dedupeWith(
    [...question.existingRecordsOffered, ...offered],
    sameStoredResource
  ).filter((existing) => offered.some((other) => sameStoredResource(existing, other)))
}

/**
 * The keys of the records of `question` that combining those under `ticked`
 * also answers for, as saved as new: each one still undecided
 * ({@link stillUndecidedOf}) that was left unticked and matches no other left
 * so. The reviewer saw it beside the ticked ones and left it out. Two left
 * unticked that match each other may still be one person, so they stay
 * undecided and are asked about alone.
 *
 * @remarks
 * A match with a record listed for an uncertain server match keeps no record
 * asked about: that record is not still undecided, since it is decided on
 * its own card, so one left unticked whose only such match is with it is
 * saved as new, though the two may be one person. The card lists both, says
 * that those left unticked are saved as new, and says the other is decided
 * on its own card.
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
): HashMap.HashMap<RecordKey.Type, RecordKey.Type> => {
  const waitsForAnswer = waitsForAnswerIn(plan)
  return HashMap.fromIterable(
    questionsOf(plan).flatMap(({ records }) => {
      const keysWaiting = records.filter(({ entry }) => waitsForAnswer(entry)).map(keyOfAsked)
      return keysWaiting.map((key) => [key, keysWaiting[0] ?? key] as const)
    })
  )
}

/**
 * The records of `plan` that name one of `question`'s by an identifier
 * several of them carry, in a file that does not say which it means
 * (`RecordReferences.Type`'s `unclearReferrals`), and that are linked to
 * none of them as the choices stand: those who share it do not all go into
 * one record. A record that is not added is none of them.
 *
 * @remarks
 * Once the question is answered this is who the answer leaves on nobody:
 * keeping two people separate says nothing of which of them such a record
 * is about. While it is open, every such record is among them.
 */
const referrersLeftUnlinkedOf = (
  plan: ImportPlan.Type,
  question: Type
): readonly PlanEntry.Type[] => {
  const keysOfQuestion = HashSet.fromIterable(question.records.map(keyOfAsked))
  const idWhereAddedOf = (key: RecordKey.Type): Option.Option<string> =>
    get(plan, key).pipe(
      Option.flatMap((entry) => terminalEntryOf(plan, entry)),
      Option.flatMap(PlanEntry.idIfAdded)
    )
  const goIntoOneRecord = (keys: readonly RecordKey.Type[]): boolean =>
    Option.exists(Option.all(keys.map(idWhereAddedOf)), (ids) =>
      Option.isSome(onlyElement(Arr.dedupe(ids)))
    )
  const referrersLeft = HashSet.fromIterable(
    plan.recordReferences.unclearReferrals
      .filter(
        ({ keys }) => keys.some((key) => HashSet.has(keysOfQuestion, key)) && !goIntoOneRecord(keys)
      )
      .map(({ referrer }) => referrer)
  )
  return plan.entries.filter(
    (entry) =>
      HashSet.has(referrersLeft, RecordKeyed.keyOf(entry)) &&
      (isUndecided(plan, entry) ||
        Option.isSome(Option.flatMap(terminalEntryOf(plan, entry), PlanEntry.idIfAdded)))
  )
}

export {
  existingRecordsStillOfferedOf,
  firstStillUndecidedByKey,
  groupsAmong,
  hasUncertainServerMatch,
  isAskedAboutOnServer,
  isDecidedByAnswer,
  isOfResourceTypeAskedAbout,
  isStillUndecided,
  Presumption,
  presumptionOf,
  questionAskingAbout,
  questionsOf,
  referrersLeftUnlinkedOf,
  savedAsNewBesideTicked,
  stillAskedAboutOf,
  stillUndecidedOf,
  tickedAtFirstOf,
}
export type { Group, RecordAskedAbout, TwoAtOdds, Type }
