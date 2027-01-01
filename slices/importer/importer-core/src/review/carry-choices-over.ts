/**
 * Carry choices over: the reviewer's choices on one plan of a batch carried
 * over onto a second plan of the same batch, made when its files are read
 * again under changed settings.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  PatientSubject,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Equal, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  ExistingRecord,
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '../domain/index.ts'
import { type MergeSequencesByExistingRecord, decideEntriesInMergeOrder } from '../merging/index.ts'
import { otherRecordCollidingWith } from './choose-existing.ts'
import { possibleMergeOf } from './possible-merges.ts'

/**
 * The reviewer's choices carried over onto a plan read again. `plan` is
 * that plan with the choices carried over. `keysOfChoicesNotCarriedOver`
 * are the keys of the records whose choice is not carried over
 * ({@link choiceCarriedOverOf}), in the order of the plan the choices were
 * made on. `keysOfEditsNotCarriedOver` are the keys of the records the
 * reviewer edited, in the same order: no edit is carried over.
 */
interface ChoicesCarriedOver {
  readonly plan: ImportPlan.Type
  readonly keysOfChoicesNotCarriedOver: readonly RecordKey.Type[]
  readonly keysOfEditsNotCarriedOver: readonly RecordKey.Type[]
}

/**
 * Whether `choice`, which `entry` of `plan` holds, is one the reviewer made,
 * and not one the presumed answer to a same-person question did: the answer
 * is confirmed or its ticks were changed, or the choice is one no answer
 * makes.
 */
const isChosenByReviewer = (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type,
  choice: RecordChoice.Type
): boolean => {
  const isOfPresumedAnswer = Option.exists(
    ImportPlan.samePersonQuestionAbout(plan, RecordKeyed.keyOf(entry)),
    ({ question, answer, isConfirmed }) =>
      !isConfirmed &&
      Equal.equals(Data.array(answer.onePerson), Data.array(question.presumedOnePerson))
  )
  return (
    !isOfPresumedAnswer ||
    RecordChoice.is('DontAdd')(choice) ||
    RecordChoice.is('MergeIntoExistingRecord')(choice)
  )
}

/** Whether the reviewer edited `entry` of `plan`: not the edit that is a combined record as built, which nobody typed. */
const isEditedByReviewer = (plan: ImportPlan.Type, entry: PlanEntry.Type): boolean => {
  const key = RecordKeyed.keyOf(entry)
  const isCombinedAsBuilt = Option.exists(
    ImportPlan.samePersonQuestionAbout(plan, key),
    ({ answer }) =>
      Option.isNone(answer.editOfCombined) &&
      SamePersonQuestion.keysCombinedBy(answer).some((combined) =>
        RecordKeyed.sameKey(combined, key)
      )
  )
  return RecordReviewed.isEdited(entry) && !isCombinedAsBuilt
}

/** A reviewer's choice beside the entry it was made on. */
interface ReviewerChoiceMade {
  readonly fromEntry: PlanEntry.Type
  readonly choice: RecordChoice.Type
}

/** The reviewer's choice in each entry of `plan` that holds one, by its record's key, but for those a same-person question's answer made: a read again asks every question afresh. */
const reviewerChoicesOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, ReviewerChoiceMade> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (fromEntry) =>
      Option.map(
        Option.filter(fromEntry.chosen, () =>
          Option.isNone(ImportPlan.samePersonQuestionAbout(plan, RecordKeyed.keyOf(fromEntry)))
        ),
        (choice) => [RecordKeyed.keyOf(fromEntry), { fromEntry, choice }] as const
      )
    )
  )

/**
 * `existing`, the server record a reviewer's merge names, as `toEntry`
 * knows it: the existing record `toEntry` lists for the same server record
 * (`PlanEntry.existingRecordsToMergeInto`: its matches, then the reviewer's
 * own pick). When `toEntry` lists none, it is `existing` itself, the
 * reviewer's own (`ChosenByReviewer`).
 */
const existingRecordIn = (
  toEntry: PlanEntry.Type,
  existing: FhirResourceWithId
): ExistingRecord.Type =>
  Arr.findFirst(PlanEntry.existingRecordsToMergeInto(toEntry), ({ resource }) =>
    sameStoredResource(resource, existing)
  ).pipe(
    Option.getOrElse((): ExistingRecord.Type => ({
      resource: existing,
      knownBy: ExistingRecord.ChosenByReviewer(),
    }))
  )

/**
 * `choice`, the reviewer's choice made on `fromEntry`, as it is carried over
 * onto `toEntry`, the same record's entry in `toPlan`, the plan it is
 * carried over to, as suggested. `mergedBeforeIt` is what has accumulated
 * into each existing record in `toPlan` when this record's turn comes.
 *
 * - A merge is carried over, adjusted. It goes into its server record as
 *   `toEntry` knows it ({@link existingRecordIn}). Of its fields taken, it
 *   keeps only those that differ from that record with what has
 *   accumulated into it applied (`possibleMergeOf`). It is `None` when
 *   another record of `toPlan` would be saved as new under that server
 *   record's id (`otherRecordCollidingWith`), as once the server no longer
 *   holds it: a pick of it is refused too.
 * - Save as new is carried over as it is, unless `toEntry` has a match
 *   `fromEntry` lacked ({@link hasNewMatch}): the reviewer chose with that
 *   server record never offered, so they decide again and it is `None`. It
 *   is `None` too for a record only its edit, which is not carried over,
 *   names a patient of ({@link onlyEditNamesPatient}).
 * - A combination into an incoming record is not: only a same-person
 *   question's answer makes one, and a read again asks that afresh.
 * - Don't add is carried over as it is.
 */
const choiceCarriedOverOf = ({
  choice,
  fromEntry,
  toEntry,
  toPlan,
  mergedBeforeIt,
}: {
  readonly choice: RecordChoice.Type
  readonly fromEntry: PlanEntry.Type
  readonly toEntry: PlanEntry.Type
  readonly toPlan: ImportPlan.Type
  readonly mergedBeforeIt: MergeSequencesByExistingRecord.Type
}): Option.Option<RecordChoice.Type> =>
  Match.value(choice).pipe(
    Match.tag('MergeIntoExistingRecord', ({ existing, fieldsTaken }) => {
      const existingInToPlan = existingRecordIn(toEntry, existing)
      const collidesWithAnotherRecord = Option.isSome(
        otherRecordCollidingWith(toPlan, RecordKeyed.keyOf(toEntry), existingInToPlan.resource)
      )
      if (collidesWithAnotherRecord) return Option.none()

      const { differences } = possibleMergeOf(
        toPlan.differencesMemo,
        toPlan.contributionsMemo,
        mergedBeforeIt,
        toEntry,
        existingInToPlan
      )
      const fieldsStillDiffering = HashSet.fromIterable(differences.map(({ field }) => field))
      return Option.some(
        RecordChoice.MergeIntoExistingRecord({
          existing: existingInToPlan.resource,
          fieldsTaken: HashSet.intersection(fieldsTaken, fieldsStillDiffering),
        })
      )
    }),
    Match.tag('CombineIntoIncomingRecord', () => Option.none()),
    Match.tag('SaveAsNewRecord', () => {
      const hasMatchNotYetOffered = hasNewMatch({ fromEntry, toEntry })
      if (hasMatchNotYetOffered) return Option.none()

      const editNotCarriedOver = RecordReviewed.editIfAny(fromEntry)
      const toResource = IncomingResource.resourceOf(toEntry)
      const wouldLosePatient = Option.exists(editNotCarriedOver, (edit) =>
        onlyEditNamesPatient({ edit, toResource })
      )
      if (wouldLosePatient) return Option.none()

      return Option.some(choice)
    }),
    Match.tag('DontAdd', () => Option.some(choice)),
    Match.exhaustive
  )

/** The server records the plan itself offers `entry`'s record (`PlanEntry.existingRecordsToMergeInto`), as literals: every one but the reviewer's own pick. */
const literalsOffered = (entry: PlanEntry.Type): ReadonlySet<string> =>
  new Set(
    PlanEntry.existingRecordsToMergeInto(entry)
      .filter(({ knownBy }) => knownBy._tag !== 'ChosenByReviewer')
      .map(({ resource }) => literalReferenceOf(resource))
  )

/**
 * Whether `toEntry`'s record is offered a server record `fromEntry`'s was
 * not, whatever its grade, one matched only to another record it may be one
 * person with included: the reviewer chose without seeing it. A write that
 * got no answer but landed leaves one, and so does a namesake stored since.
 */
const hasNewMatch = ({
  fromEntry,
  toEntry,
}: {
  readonly fromEntry: PlanEntry.Type
  readonly toEntry: PlanEntry.Type
}): boolean => {
  const offeredBefore = literalsOffered(fromEntry)
  return [...literalsOffered(toEntry)].some((literal) => !offeredBefore.has(literal))
}

/**
 * Whether `edit` names a patient and `toResource`, the same record's
 * resource in the plan carried over to, without the edit, does not
 * (`PatientSubject.isMissing`): saved as new without the edit, the record
 * would be on no patient.
 */
const onlyEditNamesPatient = ({
  edit,
  toResource,
}: {
  readonly edit: FhirResource
  readonly toResource: FhirResource
}): boolean =>
  PatientSubject.isMissing(PatientSubject.of(toResource)) &&
  !PatientSubject.isMissing(PatientSubject.of(edit))

/**
 * The reviewer's choices on `from` carried over onto `onto`, a plan of the
 * same batch read again under other settings.
 *
 * @param from - The plan the reviewer made choices on
 * @param onto - The plan of the batch as read again, as suggested
 * @returns `onto` with each reviewer's choice in `from` that is carried
 *   over, on the entry under the same key, beside the keys of the records
 *   whose choice is not carried over
 *
 * @remarks
 * Only a reviewer's choice is carried over (`PlanEntry.chosen`), never a
 * suggestion. A record the reviewer made no choice for in `from` has
 * `onto`'s suggestion, and so does a record only `onto` holds. A choice for
 * a record only `from` holds has nowhere to go, and its key is in
 * `keysOfChoicesNotCarriedOver`. A setting that changes a record's key
 * makes it another record: a health card province changing a Patient's
 * identifier, for example.
 *
 * No choice a same-person question's answer made is carried over. Don't add is
 * carried over as it is, and so is Save as new, but for two records.
 * One is read again with a match it lacked, whatever its grade: the
 * reviewer chose Save as new with that server record never offered, and it
 * may be the record itself, landed by a write that got no answer.
 * The other names a patient only in the reviewer's edit, which is not
 * carried over: saving it as new would write it on no patient. That choice
 * is not carried over, the entry has `onto`'s suggestion, and its key is in
 * `keysOfChoicesNotCarriedOver`. A merge carried over can be adjusted. It
 * goes into the server record as `onto` found it, when `onto` lists that
 * server record for the record; else into the server record the reviewer
 * chose. It keeps only the fields taken that still differ from that server
 * record in the plan returned. So a field that is the same in both never
 * turns a link into an update. It is not carried over when another record
 * would now be saved as new under that server record's id, as once the
 * server no longer holds it: the two would be written over each other.
 *
 * A record's differences depend on what has accumulated into existing when
 * its turn comes (`possibleMergeOf`). So the choices are carried over in
 * merge order (`decideEntriesInMergeOrder`). When an entry's choice is
 * carried over, every entry before it in merge order holds its final
 * choice, and the entries after it do not count. Every merge carried over
 * takes fields that are a subset of its differences in the plan returned.
 *
 * A reviewer's edit (`PlanEntry.edit`) is not carried over: `onto`'s
 * entries have their own, read under other settings, which the edit was
 * not made over. The key of each record edited in `from` is in
 * `keysOfEditsNotCarriedOver`.
 */
const carryChoicesOver = ({
  from,
  onto,
}: {
  readonly from: ImportPlan.Type
  readonly onto: ImportPlan.Type
}): ChoicesCarriedOver => {
  const reviewerChoices = reviewerChoicesOf(from)
  /** `toEntry` with the reviewer's choice for its record, when they made one and it is carried over. */
  const carryOverNext = (
    mergedBeforeIt: MergeSequencesByExistingRecord.Type,
    toEntry: PlanEntry.Type
  ): PlanEntry.Type =>
    pipe(
      HashMap.get(reviewerChoices, RecordKeyed.keyOf(toEntry)),
      Option.filter(() =>
        Option.isNone(ImportPlan.samePersonQuestionAbout(onto, RecordKeyed.keyOf(toEntry)))
      ),
      Option.flatMap(({ fromEntry, choice }) =>
        choiceCarriedOverOf({ choice, fromEntry, toEntry, toPlan: onto, mergedBeforeIt })
      ),
      Option.map((choiceCarriedOver) => PlanEntry.withChoice(toEntry, choiceCarriedOver)),
      Option.getOrElse(() => toEntry)
    )
  const plan = ImportPlan.withEntries(
    onto,
    decideEntriesInMergeOrder(onto.contributionsMemo, onto.entries, carryOverNext)
  )
  const keysOfChoicesNotCarriedOver = Arr.dedupe(
    from.entries
      .filter((fromEntry) => {
        const isReviewerChoice = Option.exists(fromEntry.chosen, (choice) =>
          isChosenByReviewer(from, fromEntry, choice)
        )
        const choiceCarriedOver = Option.flatMap(
          ImportPlan.get(plan, RecordKeyed.keyOf(fromEntry)),
          ({ chosen }) => chosen
        )
        return isReviewerChoice && Option.isNone(choiceCarriedOver)
      })
      .map((fromEntry) => ImportPlan.keyDecidedBy(from, RecordKeyed.keyOf(fromEntry)))
  )
  return {
    plan,
    keysOfChoicesNotCarriedOver,
    keysOfEditsNotCarriedOver: from.entries
      .filter((fromEntry) => isEditedByReviewer(from, fromEntry))
      .map(RecordKeyed.keyOf),
  }
}

export { carryChoicesOver }
