/**
 * How an import's state is held: private to `state/`, whose `index.ts` does
 * not export it, so nothing outside the folder reads or builds it.
 *
 * @packageDocumentation
 */
import { Data, type Option } from 'effect'

import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import type * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import type { FormatSettings } from '../registry.ts'
import type { PlanUnderReview } from './review.ts'
import type * as Work from './work.ts'

/** A read again of the plan under review's batch: the work, under its generation and the settings it reads under. */
type ReadAgain = Data.TaggedEnum.Value<Work.Type, 'ReadFormatsAgain'>

/**
 * Where an import is, with what each phase keeps: the read of the picks;
 * the plan under review, the last write's failure, the read again under
 * way and the keys of the choices the last read again could not keep; the
 * plan being written, beside the write; the plan written. Each phase that
 * awaits work holds the work, as it was started, under its generation.
 */
type HeldPhase = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChoosingFiles: Record<never, never>
  Reading: { readonly work: Data.TaggedEnum.Value<Work.Type, 'ReadPicks'> }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadFailed: Record<never, never>
  Reviewing: {
    readonly planUnderReview: PlanUnderReview
    readonly writeFailure: Option.Option<WriteFailure.Type>
    readonly readAgain: Option.Option<ReadAgain>
    readonly choicesNotKept: readonly RecordKey.Type[]
  }
  Importing: {
    readonly planUnderReview: PlanUnderReview
    readonly work: Data.TaggedEnum.Value<Work.Type, 'SendWrite'>
  }
  Imported: { readonly planUnderReview: PlanUnderReview }
}>

const HeldPhase = Data.taggedEnum<HeldPhase>()

/**
 * No record's choice not kept: the one empty list every phase holds or
 * answers while no choice is unkept, so a query answering it is the same
 * object across choices and settings changes.
 */
const NO_CHOICES_NOT_KEPT: readonly RecordKey.Type[] = []

/**
 * An import's state: every format's settings as last set, the generation
 * the last work was started under, and its phase.
 */
interface Inside {
  readonly settings: FormatSettings
  readonly generation: number
  readonly phase: HeldPhase
}

/** The key the one field of an `ImportState.Type` sits under, never exported from `state/`. */
const insideKey: unique symbol = Symbol('ImportState')

/** An import's state as callers hold it: nothing of it readable without {@link insideKey}. */
interface Held {
  readonly [insideKey]: Inside
}

/** `inside` as held. */
const hold = (inside: Inside): Held => ({ [insideKey]: inside })

/** What `held` holds. */
const insideOf = (held: Held): Inside => held[insideKey]

export { HeldPhase, hold, insideOf, NO_CHOICES_NOT_KEPT }
export type { Held, Inside, ReadAgain }
