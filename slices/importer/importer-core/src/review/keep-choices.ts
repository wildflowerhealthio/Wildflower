/**
 * Keep choices: the reviewer's choices on one plan of a batch kept on
 * another plan of the same batch, read again under other settings.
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
import {
  type MergeSequencesByRecordMergedInto,
  decideEntriesInMergeOrder,
} from '../merging/index.ts'
import { otherRecordCollidingWith } from './colliding-record.ts'
import { existingToMergeInto, possibleMergeOf } from './possible-merges.ts'

/**
 * The reviewer's choices kept on a plan read again. `plan` is that plan
 * with the choices kept. `keysOfChoicesNotKept` are the keys of the records
 * whose choice is not kept ({@link keptChoiceOf}), in the order of the plan
 * the choices were made on. `keysOfEditsNotKept` are
 * the keys of the records the reviewer edited, in the same order: no edit
 * is kept.
 */
interface KeptChoices {
  readonly plan: ImportPlan.Type
  readonly keysOfChoicesNotKept: readonly RecordKey.Type[]
  readonly keysOfEditsNotKept: readonly RecordKey.Type[]
}

/** A reviewer's choice beside the entry it was made on. */
interface ReviewerChoiceMade {
  readonly earlierEntry: PlanEntry.Type
  readonly reviewerChoice: RecordChoice.Type
}

/** The reviewer's choice in each entry of `plan` that holds one, by its record's key. */
const reviewerChoicesOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, ReviewerChoiceMade> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (entry) =>
      Option.map(
        entry.chosen,
        (reviewerChoice) =>
          [RecordKeyed.keyOf(entry), { earlierEntry: entry, reviewerChoice }] as const
      )
    )
  )

/**
 * `existing`, the server record a reviewer's merge names, as the plan read
 * again knows it. That is the existing record `entryReadAgain` lists for
 * the same server record (`PlanEntry.existingRecordsToMergeInto`: its matches, then
 * the reviewer's own pick). When `entryReadAgain` lists none, it is
 * `existing` itself, the reviewer's own (`ChosenByReviewer`).
 */
const existingRecordAsReadAgain = (
  entryReadAgain: PlanEntry.Type,
  existing: FhirResourceWithId
): ExistingRecord.Type =>
  Arr.findFirst(PlanEntry.existingRecordsToMergeInto(entryReadAgain), ({ resource }) =>
    sameStoredResource(resource, existing)
  ).pipe(
    Option.getOrElse((): ExistingRecord.Type => ({
      resource: existing,
      knownBy: ExistingRecord.ChosenByReviewer(),
    }))
  )

/**
 * `reviewerChoice`, made on `earlierEntry`, as it is kept on
 * `entryReadAgain`, the entry of the plan read again for the same record.
 * `readAgain` is that plan as suggested, and `mergeSequencesBeforeEntry` is
 * what has accumulated into records when the record's turn comes.
 *
 * - A merge is kept, adjusted. It goes into its server record as the plan
 *   read again found it ({@link existingRecordAsReadAgain}). Of its fields taken, it
 *   keeps only those that differ from that record with what has accumulated
 *   into it applied (`possibleMergeOf`). It is `None` when another record's
 *   id now collides with that server record (`otherRecordCollidingWith`), as
 *   once the server no longer holds it: a pick of it is refused too.
 * - Save as new is kept as it is, unless the record read again has a
 *   match it lacked ({@link hasNewMatch}): the reviewer chose with that
 *   server record never offered, so they decide again and it is `None`. It
 *   is `None` too for a record only its edit, which is not kept, names a
 *   patient of ({@link onlyEditNamesPatient}).
 * - A merge into an incoming record is kept as it is, unless the record
 *   read again has a match it lacked, as for Save as new, or an identity
 *   match on the server that may be its own
 *   (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`), which is where it goes,
 *   or the plan read again holds no record under its key. It is kept though
 *   the other record is no longer saved as new: the merge is not in force
 *   then (`ImportPlan.entryMergedIntoOf`), and the reviewer decides again.
 *   Its fields taken are kept too: the new record is written either way, so
 *   one that is now the same in both changes nothing.
 * - Don't add is kept as it is.
 */
const keptChoiceOf = (
  readAgain: ImportPlan.Type,
  mergeSequencesBeforeEntry: MergeSequencesByRecordMergedInto.Type,
  earlierEntry: PlanEntry.Type,
  entryReadAgain: PlanEntry.Type,
  reviewerChoice: RecordChoice.Type
): Option.Option<RecordChoice.Type> =>
  Match.value(reviewerChoice).pipe(
    Match.tag('MergeIntoExistingRecord', ({ existing, fieldsTaken }) => {
      const existingAsReadAgain = existingRecordAsReadAgain(entryReadAgain, existing)
      const collidesWithAnotherRecord = Option.isSome(
        otherRecordCollidingWith(
          readAgain,
          RecordKeyed.keyOf(entryReadAgain),
          existingAsReadAgain.resource
        )
      )
      if (collidesWithAnotherRecord) return Option.none()

      const { differences } = possibleMergeOf(
        readAgain.differencesMemo,
        readAgain.contributionsMemo,
        mergeSequencesBeforeEntry,
        entryReadAgain,
        existingToMergeInto(existingAsReadAgain)
      )
      const fieldsStillDiffering = HashSet.fromIterable(differences.map(({ field }) => field))
      return Option.some(
        RecordChoice.MergeIntoExistingRecord({
          existing: existingAsReadAgain.resource,
          fieldsTaken: HashSet.intersection(fieldsTaken, fieldsStillDiffering),
        })
      )
    }),
    Match.tag('MergeIntoIncomingRecord', ({ into }) => {
      const goesToServerRecord = PlanEntry.hasIdentityMatchThatMayBeItsOwn(entryReadAgain)
      const hasMatchNotYetOffered = hasNewMatch(earlierEntry, entryReadAgain)
      return goesToServerRecord || hasMatchNotYetOffered || !ImportPlan.has(readAgain, into)
        ? Option.none()
        : Option.some(reviewerChoice)
    }),
    Match.tag('SaveAsNewRecord', () => {
      const hasMatchNotYetOffered = hasNewMatch(earlierEntry, entryReadAgain)
      if (hasMatchNotYetOffered) return Option.none()

      const editNotKept = RecordReviewed.editIfAny(earlierEntry)
      const resourceReadAgain = IncomingResource.resourceOf(entryReadAgain)
      const wouldLosePatient = Option.exists(editNotKept, (edit) =>
        onlyEditNamesPatient({ edit, resourceReadAgain })
      )
      if (wouldLosePatient) return Option.none()

      return Option.some(reviewerChoice)
    }),
    Match.tag('DontAdd', () => Option.some(reviewerChoice)),
    Match.exhaustive
  )

/**
 * Whether `entryReadAgain`'s record has a match `earlierEntry`'s lacked
 * (`PlanEntry.matchesOf`), whatever its grade: a server record the
 * reviewer was not offered when they chose. A write that got no answer but
 * landed leaves one, and so does a namesake stored since.
 */
const hasNewMatch = (earlierEntry: PlanEntry.Type, entryReadAgain: PlanEntry.Type): boolean => {
  const earlierMatches = new Set(
    PlanEntry.matchesOf(earlierEntry).map(({ resource }) => literalReferenceOf(resource))
  )
  return PlanEntry.matchesOf(entryReadAgain).some(
    ({ resource }) => !earlierMatches.has(literalReferenceOf(resource))
  )
}

/**
 * Whether `edit` names a patient and `resourceReadAgain`, the same record
 * read again without it, does not (`PatientSubject.isMissing`): saved as new without
 * the edit, the record would be on no patient.
 */
const onlyEditNamesPatient = ({
  edit,
  resourceReadAgain,
}: {
  readonly edit: FhirResource
  readonly resourceReadAgain: FhirResource
}): boolean =>
  PatientSubject.isMissing(PatientSubject.of(resourceReadAgain)) &&
  !PatientSubject.isMissing(PatientSubject.of(edit))

/**
 * The reviewer's choices on `from` kept on `onto`, a plan of the same batch
 * read again under other settings.
 *
 * @param from - The plan the reviewer made choices on
 * @param onto - The plan of the batch as read again, as suggested
 * @returns `onto` with each reviewer's choice in `from` that is kept, on
 *   the entry under the same key, beside the keys of the records whose
 *   choice is not kept
 *
 * @remarks
 * Only a reviewer's choice is kept (`PlanEntry.chosen`), never a
 * suggestion. A record the reviewer made no choice for in `from` has
 * `onto`'s suggestion, and so does a record only `onto` holds. A choice for
 * a record only `from` holds has nowhere to go, and its key is in
 * `keysOfChoicesNotKept`. A setting that changes a record's key makes it
 * another record: a health card province changing a Patient's identifier,
 * for example.
 *
 * A merge into an incoming record is kept, unless its own record is read
 * again with a match it lacked or with an identity match that may be its
 * own, or the other record is no longer in the plan. Don't add is kept as
 * it is, and so is Save as new, but for two records. One is read again with a match it lacked, whatever its grade: the
 * reviewer chose Save as new with that server record never offered, and it
 * may be the record itself, landed by a write that got no answer.
 * The other names a patient only in the reviewer's edit, which is not kept:
 * saving it as new would write it on no patient. That choice is not kept,
 * the entry has `onto`'s suggestion, and its key is in
 * `keysOfChoicesNotKept`. A kept merge can be
 * adjusted. It goes into the server record as `onto` found it, when `onto`
 * lists that server record for the record; else into the server record the
 * reviewer chose. It keeps only the fields taken that still differ from that
 * server record in the plan returned. So a field that is the same in both
 * never turns a link into an update.
 *
 * A record's differences depend on what has accumulated into records when
 * its turn comes (`possibleMergeOf`). So the choices are kept in merge order
 * (`decideEntriesInMergeOrder`). When an entry's choice is kept, every entry
 * before it in merge order holds its final choice, and the entries after it
 * do not count. Every kept merge's fields taken are a subset of its
 * differences in the plan returned.
 *
 * A reviewer's edit (`PlanEntry.edit`) is not kept: `onto`'s entries
 * have their own, read under other settings, which the edit was not made
 * over. The key of each record edited in `from` is in `keysOfEditsNotKept`.
 */
const keepChoices = ({
  from,
  onto,
}: {
  readonly from: ImportPlan.Type
  readonly onto: ImportPlan.Type
}): KeptChoices => {
  const reviewerChoices = reviewerChoicesOf(from)
  /** `entryReadAgain` with the reviewer's choice for its record, when they made one and it is kept. */
  const keepNext = (
    mergeSequencesBeforeEntry: MergeSequencesByRecordMergedInto.Type,
    entryReadAgain: PlanEntry.Type
  ): PlanEntry.Type =>
    pipe(
      HashMap.get(reviewerChoices, RecordKeyed.keyOf(entryReadAgain)),
      Option.flatMap(({ earlierEntry, reviewerChoice }) =>
        keptChoiceOf(onto, mergeSequencesBeforeEntry, earlierEntry, entryReadAgain, reviewerChoice)
      ),
      Option.map((keptChoice) => PlanEntry.withChoice(entryReadAgain, keptChoice)),
      Option.getOrElse(() => entryReadAgain)
    )
  const plan = ImportPlan.withEntries(
    onto,
    decideEntriesInMergeOrder(onto.contributionsMemo, onto.entries, keepNext)
  )
  const keysOfChoicesNotKept = from.entries
    .filter((earlierEntry) => {
      const hasReviewerChoice = Option.isSome(earlierEntry.chosen)
      const keptChoice = Option.flatMap(
        ImportPlan.get(plan, RecordKeyed.keyOf(earlierEntry)),
        ({ chosen }) => chosen
      )
      return hasReviewerChoice && Option.isNone(keptChoice)
    })
    .map(RecordKeyed.keyOf)
  return {
    plan,
    keysOfChoicesNotKept,
    keysOfEditsNotKept: from.entries
      .filter(({ edit }) => Option.isSome(edit))
      .map(RecordKeyed.keyOf),
  }
}

export { keepChoices }
