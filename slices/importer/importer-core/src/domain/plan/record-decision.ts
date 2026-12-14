/**
 * Record decision: what it means for a value to hold what is decided for one
 * record of the import, and what can be asked of that decision through the
 * value.
 *
 * @packageDocumentation
 */
import { type Data, Option } from 'effect'

import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * The property a value answers with its record's decision under. Registered
 * (`Symbol.for`), so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/RecordDecision')

/**
 * What is decided for one record: what the plan suggested for it and why
 * (`suggestion`), and the choice the reviewer made over that (`chosen`),
 * `None` while they made none.
 */
interface Decision {
  readonly suggestion: Suggestion.Type
  readonly chosen: Option.Option<RecordChoice.Type>
}

/**
 * A value that holds the decision for one record ({@link Decision}): it
 * answers with the record's suggestion and the reviewer's choice, from which
 * come the choice the import makes for the record
 * ({@link effectiveChoiceOf}), whether the reviewer changed it
 * ({@link isChanged}) and whether the reviewer is asked about it
 * ({@link isAskedOfReviewer}).
 *
 * @remarks
 * A plan entry answers with its own suggestion and reviewer's choice. A
 * value that holds an entry (a resolved record) answers by asking it.
 *
 * The decision is what is chosen, never what the choice makes of the
 * record: the id it is written under (`PlanEntry.idIfAdded`), how the plan
 * counts it (`PlanResolution.Label`) and what is written for it are read
 * from the entry and its resolved record. It is not the reviewer's edit
 * either, which changes the record's resource
 * (`PlanEntry.reviewedResourceOf`) and leaves its choice alone. And nothing
 * here changes a decision: only an entry does (`PlanEntry.withChoice`).
 *
 * Only a class implements this, as a method on its prototype
 * (`RecordKeyed.Type` says why).
 */
interface Type {
  readonly [symbol]: () => Decision
}

/**
 * The decision `holder` holds, for a value that holds `holder` to answer
 * with. To ask something of the decision, use the functions below.
 */
const decisionOf = (holder: Type): Decision => holder[symbol]()

/** The choice the plan suggested for `holder`'s record; `None` when it left the record undecided. */
const suggestedChoiceOf = (holder: Type): Option.Option<RecordChoice.Type> =>
  decisionOf(holder).suggestion.choice

/**
 * The choice the import makes for `holder`'s record: the reviewer's, else
 * the suggestion's; `None` while neither chose.
 */
const effectiveChoiceOf = (holder: Type): Option.Option<RecordChoice.Type> =>
  Option.orElse(decisionOf(holder).chosen, () => suggestedChoiceOf(holder))

/**
 * The effective choice of `holder`'s record ({@link effectiveChoiceOf}) when
 * it merges the record into an existing record; `None` for any other choice
 * and for no choice.
 */
const effectiveChoiceIfMerge = (
  holder: Type
): Option.Option<Data.TaggedEnum.Value<RecordChoice.Type, 'MergeIntoExistingRecord'>> =>
  Option.filter(effectiveChoiceOf(holder), RecordChoice.is('MergeIntoExistingRecord'))

/** Whether `holder`'s record has no effective choice ({@link effectiveChoiceOf}), which blocks the write. */
const isUndecided = (holder: Type): boolean => Option.isNone(effectiveChoiceOf(holder))

/** Whether the reviewer chose something other than the suggestion's choice for `holder`'s record. */
const isChanged = (holder: Type): boolean =>
  Option.exists(
    decisionOf(holder).chosen,
    (chosen) =>
      !Option.exists(suggestedChoiceOf(holder), (suggested) =>
        RecordChoice.equivalence(suggested, chosen)
      )
  )

/**
 * Whether the reviewer is asked about `holder`'s record, which lists it
 * under Needs a decision: by its suggestion's reason alone
 * (`Suggestion.isAskedOfReviewer`), so it stays true once they chose.
 */
const isAskedOfReviewer = (holder: Type): boolean =>
  Suggestion.isAskedOfReviewer(decisionOf(holder).suggestion.reason)

export {
  decisionOf,
  effectiveChoiceIfMerge,
  effectiveChoiceOf,
  isAskedOfReviewer,
  isChanged,
  isUndecided,
  suggestedChoiceOf,
  symbol,
}
export type { Decision, Type }
