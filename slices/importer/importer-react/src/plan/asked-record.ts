/**
 * An asked record: what a row and a sheet show of a record a same-person
 * question asks about, whose answer is the one way to decide it.
 *
 * @packageDocumentation
 */
import {
  ImportPlan,
  type RecordKey,
  RecordKeyed,
  type SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, Option } from 'effect'

import { samePersonQuestionCardDomIdOf } from './manual-inspection-record-card-ids.ts'
import { recordFromFileOf } from './wording/row-text.ts'
import { askedRecordText, AskedRecordState } from './wording/same-person-question-text.ts'

/** What became of the record, in a sentence, and the DOM id of the card that asks. A `Data` value. */
interface Type {
  readonly text: string
  readonly questionCardDomId: string
}

/** The review the record and those combined with it are named from. */
type ReviewForAskedRecord = Pick<Review, 'readAt' | 'fileSets' | 'plan'>

/**
 * What `answer` makes of the record under `key`. Of several records
 * combined with it, the first in merge order is named: the one the others
 * go into, unless that is this record.
 */
const stateOf = (
  { readAt, fileSets, plan }: ReviewForAskedRecord,
  answer: Option.Option<SamePersonQuestion.Answer>,
  key: RecordKey.Type
): AskedRecordState =>
  Option.match(answer, {
    onNone: () => AskedRecordState.Waiting(),
    onSome: ({ onePerson }) => {
      const others = onePerson.filter((ticked) => !RecordKeyed.sameKey(ticked, key))
      const isTicked = others.length < onePerson.length
      return Option.liftPredicate(others, Arr.isNonEmptyReadonlyArray).pipe(
        Option.filter(() => isTicked),
        Option.flatMap(([first]) => ImportPlan.get(plan, first)),
        Option.map((entry) =>
          AskedRecordState.Combined({
            named: recordFromFileOf(readAt, { fileSets }, entry),
            others: others.length,
          })
        ),
        Option.getOrElse(() => AskedRecordState.Separate())
      )
    },
  })

/** What is shown of the record of `review` under `key`; `None` for one no same-person question asks about. */
const ifAsked = (review: ReviewForAskedRecord, key: RecordKey.Type): Option.Option<Type> =>
  Option.zipWith(
    ImportPlan.samePersonQuestionAbout(review.plan, key),
    samePersonQuestionCardDomIdOf(review.plan, key),
    ({ answer }, questionCardDomId) =>
      Data.struct({ text: askedRecordText(stateOf(review, answer, key)), questionCardDomId })
  )

export { ifAsked }
export type { Type }
