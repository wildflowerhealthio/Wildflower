/**
 * Where an import is: the phase of an import's state.
 *
 * @packageDocumentation
 */
import { Data, type Option } from 'effect'

import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import type * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import type { PlanUnderReview } from './review.ts'
import type * as Work from './work.ts'

/**
 * Where an import is, and what each phase holds.
 *
 * - `ChoosingFiles`: nothing is picked yet.
 * - `Reading`: the picks are read, by `work`.
 * - `ReadFailed`: the picks could not be planned.
 * - `Reviewing`: the plan is under review. `writeFailure` says why the
 *   last write did not end in an import. `readAgain` is the read again
 *   under way, if any. `choicesNotKept` holds the keys of the records whose
 *   choice the last read again could not keep.
 * - `Importing`: the plan is written, by `work`.
 * - `Imported`: the plan is written.
 *
 * Each piece of work is held as it was started, under its generation.
 */
type Phase = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChoosingFiles: Record<never, never>
  Reading: { readonly work: Work.ReadPicks }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadFailed: Record<never, never>
  Reviewing: {
    readonly planUnderReview: PlanUnderReview
    readonly writeFailure: Option.Option<WriteFailure.Type>
    readonly readAgain: Option.Option<Work.ReadFormatsAgain>
    readonly choicesNotKept: readonly RecordKey.Type[]
  }
  Importing: { readonly planUnderReview: PlanUnderReview; readonly work: Work.SendWrite }
  Imported: { readonly planUnderReview: PlanUnderReview }
}>

const Phase = Data.taggedEnum<Phase>()

export { Phase }
