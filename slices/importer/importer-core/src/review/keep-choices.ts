/**
 * Keep choices: the reviewer's choices on one plan of a batch kept on
 * another plan of the same batch, read again under other settings.
 *
 * @packageDocumentation
 */
import {
  type FhirResourceWithId,
  literalReferenceOf,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  type ContributionsMemo,
  type DifferencesMemo,
  ExistingRecord,
  ImportPlan,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordWithCandidates,
} from '../domain/index.ts'
import { type MergeSequencesByExistingRecord, decideEntriesInMergeOrder } from '../merging/index.ts'
import { possibleMergeOf } from './possible-merges.ts'

/**
 * The reviewer's choices kept on a plan read again. `plan` is that plan
 * with the choices kept. `keysOfChoicesNotKept` are the keys of the records
 * whose choice is not kept ({@link isChoiceKept}), in the order of the plan
 * the choices were made on. `keysOfEditsNotKept` are
 * the keys of the records the reviewer edited, in the same order: no edit
 * is kept.
 */
interface KeptChoices {
  readonly plan: ImportPlan.Type
  readonly keysOfChoicesNotKept: readonly RecordKey.Type[]
  readonly keysOfEditsNotKept: readonly RecordKey.Type[]
}

/** The reviewer's choice in each entry of `plan` that holds one, by its record's key. */
const reviewerChoicesOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<RecordKey.Type, RecordChoice.Type> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, ({ record, chosen }) =>
      Option.map(chosen, (choice) => [RecordKeyed.keyOf(record), choice] as const)
    )
  )

/**
 * `existing`, the server record a reviewer's merge names, as the plan read
 * again knows it. That is the existing record `entry` lists for the same
 * server record (`PlanEntry.existingRecordsOf`: its candidates and the
 * record under its derived id). When `entry` lists none, it is `existing`
 * itself, the reviewer's own (`ChosenByReviewer`).
 */
const reboundExistingOf = (
  entry: PlanEntry.Type,
  existing: FhirResourceWithId
): ExistingRecord.Type =>
  Arr.findFirst(PlanEntry.existingRecordsOf(entry), ({ resource }) =>
    sameStoredResource(resource, existing)
  ).pipe(
    Option.getOrElse((): ExistingRecord.Type => ({
      resource: existing,
      knownBy: ExistingRecord.ChosenByReviewer(),
    }))
  )

/**
 * `choice` as it is kept on `entry`, an entry of the plan read again.
 * `mergeSequencesBeforeEntry` is what has accumulated into existing when
 * the entry's record's turn comes. A merge goes into its server record as the
 * plan read again found it ({@link reboundExistingOf}). Of its fields
 * taken, it keeps only those that differ from that record with what has
 * accumulated into it applied (`possibleMergeOf`). Save as new and don't
 * add are kept as they are, when kept at all ({@link isChoiceKept}).
 */
const keptChoiceOf = (
  differencesMemo: DifferencesMemo.Type,
  contributionsMemo: ContributionsMemo.Type,
  mergeSequencesBeforeEntry: MergeSequencesByExistingRecord.Type,
  entry: PlanEntry.Type,
  choice: RecordChoice.Type
): RecordChoice.Type =>
  Match.value(choice).pipe(
    Match.tag('MergeIntoExistingRecord', ({ existing, fieldsTaken }) => {
      const rebound = reboundExistingOf(entry, existing)
      const { differences } = possibleMergeOf(
        differencesMemo,
        contributionsMemo,
        mergeSequencesBeforeEntry,
        entry,
        rebound
      )
      return RecordChoice.MergeIntoExistingRecord({
        existing: rebound.resource,
        fieldsTaken: HashSet.intersection(
          fieldsTaken,
          HashSet.fromIterable(differences.map(({ field }) => field))
        ),
      })
    }),
    Match.tag('SaveAsNewRecord', 'DontAdd', () => choice),
    Match.exhaustive
  )

/**
 * Whether `readAgain`'s record has an identity match `entry`'s lacked
 * (`RecordWithCandidates.identityMatchesOf`): a server record the earlier
 * read did not find, as a write that got no answer but landed leaves.
 */
const hasNewIdentityMatch = (entry: PlanEntry.Type, readAgain: PlanEntry.Type): boolean => {
  const earlierMatches = new Set(
    RecordWithCandidates.identityMatchesOf(entry).map(literalReferenceOf)
  )
  return RecordWithCandidates.identityMatchesOf(readAgain).some(
    (match) => !earlierMatches.has(literalReferenceOf(match))
  )
}

/**
 * Whether the reviewer's choice in `entry`, an entry of `from`, is kept on
 * `onto`. It is not when `onto` holds no entry for its record, nor when it
 * is Save as new and the record read again has an identity match it lacked
 * ({@link hasNewIdentityMatch}): saved as new, it would be a second copy of
 * that server record, so the reviewer decides again.
 */
const isChoiceKept = (onto: ImportPlan.Type, entry: PlanEntry.Type): boolean =>
  Option.exists(
    ImportPlan.get(onto, RecordKeyed.keyOf(entry)),
    (readAgain) =>
      !(
        Option.exists(entry.chosen, RecordChoice.is('SaveAsNewRecord')) &&
        hasNewIdentityMatch(entry, readAgain)
      )
  )

/**
 * The key of each record of `from` whose reviewer's choice is not kept on
 * `onto` ({@link isChoiceKept}), in `from`'s order.
 */
const keysOfChoicesNotKeptOf = (
  from: ImportPlan.Type,
  onto: ImportPlan.Type
): readonly RecordKey.Type[] =>
  Arr.filterMap(from.entries, (entry) =>
    Option.isSome(entry.chosen) && !isChoiceKept(onto, entry)
      ? Option.some(RecordKeyed.keyOf(entry))
      : Option.none()
  )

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
 * Don't add is kept as it is, and so is Save as new, but for a record
 * read again with an identity match it lacked: a write that got no answer
 * may have landed it, so saving it as new could write a second copy. That
 * choice is not kept, the entry has `onto`'s suggestion, and its key is in
 * `keysOfChoicesNotKept`. A kept merge can be
 * adjusted. It goes into the server record as `onto` found it, when `onto`
 * lists that server record for the record; else into the server record the
 * reviewer chose. It keeps only the fields taken that still differ from that
 * server record in the plan returned. So a field that is the same in both
 * never turns a link into an update.
 *
 * A record's differences depend on what has accumulated into existing when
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
  const keysOfChoicesNotKept = keysOfChoicesNotKeptOf(from, onto)
  const reviewerChoices = HashMap.removeMany(reviewerChoicesOf(from), keysOfChoicesNotKept)
  /** `entry` with the reviewer's choice for its record kept, when they made one. */
  const keepNext = (
    mergeSequencesBeforeEntry: MergeSequencesByExistingRecord.Type,
    entry: PlanEntry.Type
  ): PlanEntry.Type =>
    pipe(
      HashMap.get(reviewerChoices, RecordKeyed.keyOf(entry)),
      Option.map((choice) =>
        keptChoiceOf(
          onto.differencesMemo,
          onto.contributionsMemo,
          mergeSequencesBeforeEntry,
          entry,
          choice
        )
      ),
      Option.map((keptChoice) => PlanEntry.withChoice(entry, keptChoice)),
      Option.getOrElse(() => entry)
    )
  return {
    plan: ImportPlan.withEntries(
      onto,
      decideEntriesInMergeOrder(onto.contributionsMemo, onto.entries, keepNext)
    ),
    keysOfChoicesNotKept,
    keysOfEditsNotKept: from.entries
      .filter(({ edit }) => Option.isSome(edit))
      .map(RecordKeyed.keyOf),
  }
}

export { keepChoices }
export type { KeptChoices }
