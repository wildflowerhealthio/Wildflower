/**
 * Answer summary: what a same-person question's card says of the records
 * answered, read off their choices: who they are, and where they go.
 *
 * @packageDocumentation
 */
import {
  ImportPlan,
  type PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { CombinedRecords } from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Option } from 'effect'

import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import { rowTitleOf } from '../../wording/row-text.ts'
import { type DecidedTogetherText, WhoTheyAre } from '../../wording/same-person-question-text.ts'
import {
  isInCombination,
  type RecordAskedAbout,
  type ReviewOfQuestion,
} from '../who-is-asked-about.ts'
import { nameOfOnePersonOf } from './names-on-card.ts'

/**
 * Where the records of `answered` go, as the answer says it (`answerText`):
 * each combination they are in, counted whole, then those decided alone, by
 * where they go.
 */
const decidedTogetherOf = (
  review: ReviewOfQuestion,
  answered: readonly RecordAskedAbout[]
): readonly DecidedTogetherText[] => {
  const whereItGoesOf = (entry: PlanEntry.Type): DecidedTogetherText['whereItGoes'] =>
    CombinedRecordText.whereKeptRecordGoesBy(
      review.readAt,
      ImportPlan.terminalChoiceOf(review.plan, entry)
    )
  const [alone, inCombination] = Arr.partition(answered, ({ entry }) =>
    isInCombination(review, entry)
  )
  const keptEntries = Arr.dedupeWith(
    Arr.filterMap(inCombination, ({ entry }) => ImportPlan.terminalEntryOf(review.plan, entry)),
    (first: PlanEntry.Type, second: PlanEntry.Type) => RecordKeyed.sameKey(first, second)
  )
  return [
    ...keptEntries.map((kept) => ({
      count:
        1 +
        CombinedRecords.otherConstituentsOf(review.combinedRecords, RecordKeyed.keyOf(kept)).length,
      isCombined: true,
      whereItGoes: whereItGoesOf(kept),
    })),
    ...groupInOrder(alone, ({ entry }) => {
      const whereItGoes = whereItGoesOf(entry)
      // Two existing records can go by one name, and are two places.
      const existingId =
        whereItGoes._tag === 'IntoServerRecord'
          ? ImportPlan.idIfAdded(review.plan, entry)
          : Option.none<string>()
      return Data.struct({ whereItGoes, existingId })
    }).map(({ key: { whereItGoes }, items }) => ({
      count: items.length,
      isCombined: false,
      whereItGoes,
    })),
  ]
}

/**
 * The name of one person the records of `putTogether` are, all going into
 * one record: the combined record's, when one of them is a combination's
 * (`ImportPlan.terminalEntryOf`); else their names combined
 * (`nameOfOnePersonOf`).
 */
const nameOfPutTogether = (
  review: ReviewOfQuestion,
  putTogether: Arr.NonEmptyReadonlyArray<RecordAskedAbout>
): string => {
  const entries = Arr.map(putTogether, ({ entry }) => entry)
  return Arr.findFirst(entries, (entry) => isInCombination(review, entry)).pipe(
    Option.flatMap((inCombination) => ImportPlan.terminalEntryOf(review.plan, inCombination)),
    Option.map((combined) => rowTitleOf(review.readAt, combined)),
    Option.getOrElse(() => nameOfOnePersonOf(review.readAt, entries))
  )
}

/**
 * Who the records of `answered` are of, by the answer: those that go into one
 * record, combined or into one existing record, are one person's. No two of
 * them are separate people only when each is saved as new or goes into an
 * existing record; else nothing was said of who they are.
 */
const whoTheyAreOf = (
  review: ReviewOfQuestion,
  answered: readonly RecordAskedAbout[]
): WhoTheyAre => {
  const { plan } = review
  const putTogether = groupInOrder(answered, ({ entry }) =>
    ImportPlan.idIfAdded(plan, entry).pipe(
      Option.map((id): string | RecordKey.Type => id),
      Option.orElse(() => Option.map(ImportPlan.terminalEntryOf(plan, entry), RecordKeyed.keyOf)),
      Option.getOrElse(() => RecordKeyed.keyOf(entry))
    )
  ).filter(({ items }) => items.length > 1 || isInCombination(review, items[0].entry))
  const [onlyPerson, ...morePeople] = putTogether
  if (onlyPerson === undefined) {
    const isEachAdded = answered.every(({ entry }) =>
      Option.exists(
        ImportPlan.terminalChoiceOf(plan, entry),
        (choice) => !RecordChoice.is('DontAdd')(choice)
      )
    )
    return isEachAdded ? WhoTheyAre.Separate() : WhoTheyAre.NotSaid()
  }
  if (morePeople.length > 0) return WhoTheyAre.SeveralPeople()
  return WhoTheyAre.OnePerson({
    name: nameOfPutTogether(review, onlyPerson.items),
    apart: answered.length - onlyPerson.items.length,
  })
}

export { decidedTogetherOf, whoTheyAreOf }
