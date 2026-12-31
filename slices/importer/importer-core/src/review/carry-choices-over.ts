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
import { Array as Arr, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  ExistingRecord,
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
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

/** A reviewer's choice beside the entry it was made on. */
interface ReviewerChoiceMade {
  readonly fromEntry: PlanEntry.Type
  readonly choice: RecordChoice.Type
}

/** The reviewer's choice in each entry of `plan` that holds one, by its record's key. */
const reviewerChoicesOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, ReviewerChoiceMade> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (fromEntry) =>
      Option.map(
        fromEntry.chosen,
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
 * - A combination into an incoming record is carried over as it is, unless
 *   `toPlan` holds no record under its key, or `toEntry` has a match
 *   `fromEntry` lacked, as for Save as new, or an identity match on the
 *   server that may be its own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`),
 *   which is where it goes.
 * - Don't add is carried over as it is.
 *
 * SKETCH (#1470). Two things change:
 * - A match `fromEntry` lacked ({@link hasNewMatch}) is one on the server or
 *   one with another record of the import. So "Keep separate" is carried
 *   over, and a record that gains a match nobody was asked about is asked
 *   about again.
 * - A combination is not carried over when its terminal record has gained
 *   an identity match on the server that may be its own: each of the
 *   others is asked about again, with that server record offered
 *   (`SamePersonQuestion.existingRecordsOffered`).
 *
 * To decide (question 1 of the PR): a combination carried over loses the
 * JSON the reviewer checked, as every edit is lost on a read again. We
 * propose that a combination whose terminal record was edited is not
 * carried over, and its question is asked again.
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
    Match.tag('CombineIntoIncomingRecord', ({ nextConstituent }) => {
      const goesToServerRecord = PlanEntry.hasIdentityMatchThatMayBeItsOwn(toEntry)
      const hasMatchNotYetOffered = hasNewMatch({ fromEntry, toEntry })
      const isOtherRecordGone = !ImportPlan.has(toPlan, nextConstituent)
      return goesToServerRecord || hasMatchNotYetOffered || isOtherRecordGone
        ? Option.none()
        : Option.some(choice)
    }),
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

/**
 * Whether `toEntry`'s record has a match `fromEntry`'s lacked
 * (`PlanEntry.matchesOf`), whatever its grade: a server record the
 * reviewer was not offered when they chose. A write that got no answer but
 * landed leaves one, and so does a namesake stored since.
 */
const hasNewMatch = ({
  fromEntry,
  toEntry,
}: {
  readonly fromEntry: PlanEntry.Type
  readonly toEntry: PlanEntry.Type
}): boolean => {
  const fromMatches = new Set(
    PlanEntry.matchesOf(fromEntry).map(({ resource }) => literalReferenceOf(resource))
  )
  return PlanEntry.matchesOf(toEntry).some(
    ({ resource }) => !fromMatches.has(literalReferenceOf(resource))
  )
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
 * A combination into an incoming record is carried over, unless its own record is
 * read again with a match it lacked or with an identity match that may be
 * its own, or the other record is no longer in the plan. Don't add is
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
  const keysOfChoicesNotCarriedOver = from.entries
    .filter((fromEntry) => {
      const hasReviewerChoice = Option.isSome(fromEntry.chosen)
      const choiceCarriedOver = Option.flatMap(
        ImportPlan.get(plan, RecordKeyed.keyOf(fromEntry)),
        ({ chosen }) => chosen
      )
      return hasReviewerChoice && Option.isNone(choiceCarriedOver)
    })
    .map(RecordKeyed.keyOf)
  return {
    plan,
    keysOfChoicesNotCarriedOver,
    keysOfEditsNotCarriedOver: from.entries
      .filter(({ edit }) => Option.isSome(edit))
      .map(RecordKeyed.keyOf),
  }
}

export { carryChoicesOver }
