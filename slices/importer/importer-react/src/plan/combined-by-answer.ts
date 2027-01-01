/**
 * Combined by answer: what a row and a sheet show in place of the choice of
 * a record a same-person question's answer combines with others.
 *
 * @packageDocumentation
 */
import {
  ImportPlan,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { type Review } from '@wildflowerhealthio/importer-core/review'
import { Data, Option, pipe } from 'effect'

import { samePersonQuestionCardDomIdOf } from './manual-inspection-record-card-ids.ts'
import { rowTitleOf } from './wording/row-text.ts'

/** The name the combined person is saved under, the reviewer's edit included, and the DOM id of the question's card. A `Data` value. */
interface Type {
  readonly savedAs: string
  readonly questionCardDomId: string
}

/** What is shown of the record of `review` under `key`; `None` for one no answer combines: no question asks about it, or it is left on its own. */
const ifCombined = (
  { readAt, plan }: Pick<Review, 'readAt' | 'plan'>,
  key: RecordKey.Type
): Option.Option<Type> =>
  pipe(
    ImportPlan.samePersonQuestionAbout(plan, key),
    Option.filter(({ answer }) =>
      SamePersonQuestion.keysCombinedBy(answer).some((combined) =>
        RecordKeyed.sameKey(combined, key)
      )
    ),
    Option.flatMap(() => ImportPlan.get(plan, key)),
    Option.flatMap((entry) => ImportPlan.terminalEntryOf(plan, entry)),
    Option.zipWith(samePersonQuestionCardDomIdOf(plan, key), (kept, questionCardDomId) =>
      Data.struct({ savedAs: rowTitleOf(readAt, kept), questionCardDomId })
    )
  )

export { ifCombined }
export type { Type }
