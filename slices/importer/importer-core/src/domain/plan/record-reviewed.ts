/**
 * Record reviewed: what it means for a value to hold one record of the
 * import as reviewed, and what can be asked of the review through the value.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { type Data, Option } from 'effect'

import * as IncomingResource from '../records/incoming-resource.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordChoice from './record-choice.ts'
import * as Suggestion from './suggestion.ts'

/**
 * The property a value answers with its record's review under. Registered
 * (`Symbol.for`), so two copies of this module in one bundle agree on it.
 */
const symbol: unique symbol = Symbol.for('@wildflowerhealthio/importer-core/RecordReviewed')

/**
 * What review made of one record: what the plan suggested for it and why
 * (`suggestion`), the choice the reviewer made over that (`chosen`), and the
 * reviewer's edit of its incoming resource (`edit`). `chosen` and `edit` are
 * `None` while the reviewer made none.
 */
interface Review {
  readonly suggestion: Suggestion.Type
  readonly chosen: Option.Option<RecordChoice.Type>
  readonly edit: Option.Option<FhirResource>
}

/**
 * A value that holds one record as reviewed: it holds the record's incoming
 * resource (`IncomingResource.Type`) and answers here with what review made
 * of the record ({@link Review}).
 *
 * @remarks
 * Review does the same to the record's choice and to its resource. Each has
 * what came, what the reviewer put over it, and the result:
 *
 * - The choice: the suggestion's ({@link suggestedChoiceOf}), the
 *   reviewer's over it, and the effective choice ({@link effectiveChoiceOf});
 *   {@link isChanged} when the reviewer's differs from the suggestion's.
 * - The resource: the incoming one (`IncomingResource.resourceOf`), the
 *   reviewer's edit over it ({@link editIfAny}), and the resource as
 *   reviewed ({@link reviewedResourceOf}); {@link isEdited} when there is an
 *   edit.
 *
 * A plan entry holds the three as its own fields, so it answers with
 * itself. A value that holds an entry (a resolved record) answers by asking
 * it. A
 * file-set record and an incoming record do not answer: nothing has reviewed
 * them.
 *
 * This is where review ends, never what resolving makes of it: the id the
 * record is written under (`ImportPlan.idIfAdded`), how the plan counts it
 * (`PlanResolution.Label`), its resource as resolved and what is written
 * for it are read from the entry and its resolved record. And nothing here
 * changes a review: only an entry does (`PlanEntry.withChoice`,
 * `withChoiceCleared`, `withEdit`), since a choice the edit does not stand
 * under removes the edit (`PlanEntry.keepsEdit`), as does a change to what
 * a record ahead of it contributes (`ImportPlan.choose`).
 *
 * Only a class implements this, as a method on its prototype
 * (`RecordKeyed.Type` says why).
 */
interface Type extends IncomingResource.Type {
  readonly [symbol]: () => Review
}

/**
 * The review `holder` holds, for a value that holds `holder` to answer
 * with. To ask something of the review, use the functions below.
 */
const reviewOf = (holder: Type): Review => holder[symbol]()

/** The choice the plan suggested for `holder`'s record; `None` when it left the record undecided. */
const suggestedChoiceOf = (holder: Type): Option.Option<RecordChoice.Type> =>
  reviewOf(holder).suggestion.choice

/**
 * The choice the import makes for `holder`'s record: the reviewer's, else
 * the suggestion's; `None` while neither chose.
 */
const effectiveChoiceOf = (holder: Type): Option.Option<RecordChoice.Type> =>
  Option.orElse(reviewOf(holder).chosen, () => suggestedChoiceOf(holder))

/**
 * The effective choice of `holder`'s record ({@link effectiveChoiceOf}) when
 * it merges the record into an existing record; `None` for any other choice
 * and for no choice.
 */
const effectiveChoiceIfMergeIntoExisting = (
  holder: Type
): Option.Option<Data.TaggedEnum.Value<RecordChoice.Type, 'MergeIntoExistingRecord'>> =>
  Option.filter(effectiveChoiceOf(holder), RecordChoice.is('MergeIntoExistingRecord'))

/**
 * The key of the next constituent the effective choice of `holder`'s record
 * ({@link effectiveChoiceOf}) combines it into; `None` for a terminal choice
 * and for no choice.
 */
const nextConstituentOf = (holder: Type): Option.Option<RecordKey.Type> =>
  Option.flatMap(effectiveChoiceOf(holder), RecordChoice.nextConstituentOf)

/** Whether the effective choice of `holder`'s record combines it into another incoming record. */
const isCombinedIntoIncoming = (holder: Type): boolean => Option.isSome(nextConstituentOf(holder))

/**
 * Whether `holder`'s record has no effective choice ({@link effectiveChoiceOf}).
 * Read of an entry alone; whether anything is decided for a record combined
 * into an incoming record is the plan's `ImportPlan.isUndecided`, which asks
 * this of its terminal entry.
 */
const isUndecided = (holder: Type): boolean => Option.isNone(effectiveChoiceOf(holder))

/** Whether the reviewer chose something other than the suggestion's choice for `holder`'s record. */
const isChanged = (holder: Type): boolean =>
  Option.exists(
    reviewOf(holder).chosen,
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
  Suggestion.isAskedOfReviewer(reviewOf(holder).suggestion.reason)

/** Whether `holder`'s record is the reviewer's to decide, on a card of its own or on its same-person question's (`Suggestion.isLeftToReviewer`). It stays true once they chose. */
const isLeftToReviewer = (holder: Type): boolean =>
  Suggestion.isLeftToReviewer(reviewOf(holder).suggestion.reason)

/** The reviewer's edit of `holder`'s incoming resource; `None` while they made none. */
const editIfAny = (holder: Type): Option.Option<FhirResource> => reviewOf(holder).edit

/** Whether the reviewer edited `holder`'s resource. */
const isEdited = (holder: Type): boolean => Option.isSome(editIfAny(holder))

/**
 * `holder`'s resource as reviewed: the reviewer's edit, else its incoming
 * resource (`IncomingResource.resourceOf`).
 */
const reviewedResourceOf = (holder: Type): FhirResource =>
  Option.getOrElse(editIfAny(holder), () => IncomingResource.resourceOf(holder))

export {
  editIfAny,
  effectiveChoiceIfMergeIntoExisting,
  effectiveChoiceOf,
  isAskedOfReviewer,
  isChanged,
  isLeftToReviewer,
  isEdited,
  isCombinedIntoIncoming,
  isUndecided,
  nextConstituentOf,
  reviewedResourceOf,
  reviewOf,
  suggestedChoiceOf,
  symbol,
}
export type { Review, Type }
