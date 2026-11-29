/**
 * An import's state: one value, changed only by events through one pure
 * reducer ({@link apply}), and read only through its queries.
 *
 * @remarks
 * The value is opaque: nothing outside `state/` can see how it is held, or
 * whether a query works its answer out, remembers it, or reads something
 * the reducer kept. Every query answers the same object for the same state,
 * so a component or an effect can depend on what it answers: `phaseOf`,
 * `reviewOf` and `settingsStatusOf` remember what they work out, once per
 * state; `filesReadOf` and `settingsAsSetOf` answer the same object for as
 * long as what they answer is the same, a choice made meanwhile included;
 * and the others answer values the state holds. The state asks for
 * asynchronous work ({@link pendingWorkOf}) and never starts it: `runWork`
 * runs it and gives back the event that reports it.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import type * as RecordKey from '../pipeline/4-group/record-key.ts'
import type * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import type { BatchCopies } from '../read/read-batch-copies.ts'
import type { FormatSettings } from '../registry.ts'
import { applyToPhase } from './apply-to-phase.ts'
import type * as ImportEvent from './import-event.ts'
import { HeldPhase, type Held, hold, type Inside, insideOf, NO_CHOICES_NOT_KEPT } from './inside.ts'
import { type PlanUnderReview, type Review, reviewOfPlan } from './review.ts'
import {
  type SettingsStatus,
  settingsStatusOf as settingsStatusOfReview,
} from './settings-status.ts'
import type * as Work from './work.ts'

/** An import's state. Opaque: read it through this namespace's queries, change it with {@link apply}. */
type Type = Held

/**
 * Where an import is: choosing files, reading them, unable to plan them,
 * reviewing the plan, writing it, or done; the last three with the review
 * of the plan.
 */
type Phase = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChoosingFiles: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ReadFailed: Record<never, never>
  Reviewing: { readonly review: Review }
  Importing: { readonly review: Review }
  Imported: { readonly review: Review }
}>

const Phase = Data.taggedEnum<Phase>()

/** A fresh import: choosing files, every format's settings `settings`. */
const initial = (settings: FormatSettings): Type =>
  hold({ settings, generation: 0, phase: HeldPhase.ChoosingFiles() })

/** The work `phase` awaits, as it was started; `None` when it awaits none. */
const awaitedWorkOf = (phase: HeldPhase): Option.Option<Work.Type> =>
  HeldPhase.$match(phase, {
    ChoosingFiles: () => Option.none(),
    Reading: ({ work }) => Option.some(work),
    ReadFailed: () => Option.none(),
    Reviewing: ({ readAgain }) => readAgain,
    Importing: ({ work }) => Option.some(work),
    Imported: () => Option.none(),
  })

/**
 * `state` after `event`: the settings as a `SettingsChanged` sets them, the
 * phase moved on by the event (`applyToPhase`), and the generation of the
 * last work started, which work an event starts runs one past; `state`
 * itself when nothing changes.
 *
 * @remarks
 * A report of work is taken only while the phase awaits that work under
 * the report's generation, so a report a later event overtook changes
 * nothing. The generation is the highest yet, never one a phase awaits:
 * after starting over, no phase awaits work, and the next work must still
 * run under a generation no report of earlier work carries.
 */
const apply = (state: Type, event: ImportEvent.Type): Type => {
  const before = insideOf(state)
  const settings =
    event._tag === 'SettingsChanged'
      ? { ...before.settings, [event.format]: event.settings }
      : before.settings
  const phase = applyToPhase(before.phase, event, {
    settings,
    nextGeneration: before.generation + 1,
  })
  if (settings === before.settings && phase === before.phase) return state
  const generation = Option.match(awaitedWorkOf(phase), {
    onNone: () => before.generation,
    onSome: (work) => Math.max(before.generation, work.generation),
  })
  return hold({ settings, phase, generation })
}

/** `query` answered once per state: the same object each time it is asked of the same state. */
const answeredOncePerState = <A extends object>(
  query: (inside: Inside) => A
): ((state: Type) => A) => {
  const answers = new WeakMap<Type, A>()
  return (state) => {
    const answered = answers.get(state)
    if (answered !== undefined) return answered
    const answer = query(insideOf(state))
    answers.set(state, answer)
    return answer
  }
}

/** Where the import is, with the review of its plan in the phases that have one. */
const phaseOf: (state: Type) => Phase = answeredOncePerState(({ phase }) =>
  HeldPhase.$match(phase, {
    ChoosingFiles: () => Phase.ChoosingFiles(),
    Reading: () => Phase.Reading(),
    ReadFailed: () => Phase.ReadFailed(),
    Reviewing: ({ planUnderReview }) => Phase.Reviewing({ review: reviewOfPlan(planUnderReview) }),
    Importing: ({ planUnderReview }) => Phase.Importing({ review: reviewOfPlan(planUnderReview) }),
    Imported: ({ planUnderReview }) => Phase.Imported({ review: reviewOfPlan(planUnderReview) }),
  })
)

/** The plan under review, while reviewing, importing or imported. */
const planUnderReviewOf = (phase: HeldPhase): Option.Option<PlanUnderReview> =>
  phase._tag === 'Reviewing' || phase._tag === 'Importing' || phase._tag === 'Imported'
    ? Option.some(phase.planUnderReview)
    : Option.none()

/** Every format's settings as the person last set them: what the next read runs under. */
const settingsOf = (state: Type): FormatSettings => insideOf(state).settings

/**
 * The review of the plan, while reviewing, importing or imported; the same
 * object while the plan is the same, a settings change or a read again
 * under way included.
 */
const reviewOf: (state: Type) => Option.Option<Review> = answeredOncePerState(({ phase }) =>
  Option.map(planUnderReviewOf(phase), reviewOfPlan)
)

/** Whether the files are being read again under the settings as set. */
const isReadingAgain = ({ phase }: Inside): boolean =>
  phase._tag === 'Reviewing' && Option.isSome(phase.readAgain)

/**
 * Whether the plan under review was read under the settings as set
 * (`settingsStatusOf` of the review): `None` with no review.
 */
const settingsStatusOf: (state: Type) => Option.Option<SettingsStatus> = answeredOncePerState(
  (inside) =>
    Option.map(planUnderReviewOf(inside.phase), (planUnderReview) =>
      settingsStatusOfReview(reviewOfPlan(planUnderReview), isReadingAgain(inside), inside.settings)
    )
)

/** The files a plan under review was read from, as read, and the instant they were first read at. */
type FilesRead = Pick<Review, 'batchCopies' | 'readAt'>

/** Each files read answered, by the batch it holds. */
const filesReads = new WeakMap<BatchCopies, Option.Option<FilesRead>>()

/**
 * The files the plan under review was read from, and when, while
 * reviewing, importing or imported: the same object for as long as the
 * batch as read and its instant are the same, a choice or a settings change
 * made meanwhile included; a new one once a read again lands.
 */
const filesReadOf = (state: Type): Option.Option<FilesRead> =>
  Option.flatMap(planUnderReviewOf(insideOf(state).phase), ({ batchCopies, readAt }) => {
    const answered = filesReads.get(batchCopies)
    if (
      answered !== undefined &&
      Option.exists(answered, (filesRead) => filesRead.readAt === readAt)
    )
      return answered
    const answer = Option.some({ batchCopies, readAt })
    filesReads.set(batchCopies, answer)
    return answer
  })

/**
 * Every format's settings as the person last set them, and whether the plan
 * under review was read under them.
 */
interface SettingsAsSet {
  readonly settings: FormatSettings
  readonly status: SettingsStatus
}

/** Settings as set answered, by whether a read again runs. */
type SettingsAsSetByRereading = Map<boolean, Option.Option<SettingsAsSet>>

/**
 * Each settings as set answered, by the settings as set, then the settings
 * the plan under review was read under, then whether a read again runs.
 */
const settingsAsSets = new WeakMap<
  FormatSettings,
  WeakMap<FormatSettings, SettingsAsSetByRereading>
>()

/** The answers kept for `settings` as set and the plan under review read under `readUnder`. */
const settingsAsSetsFor = (
  settings: FormatSettings,
  readUnder: FormatSettings
): SettingsAsSetByRereading => {
  const byReadUnder =
    settingsAsSets.get(settings) ?? new WeakMap<FormatSettings, SettingsAsSetByRereading>()
  settingsAsSets.set(settings, byReadUnder)
  const byRereading = byReadUnder.get(readUnder) ?? new Map<boolean, Option.Option<SettingsAsSet>>()
  byReadUnder.set(readUnder, byRereading)
  return byRereading
}

/**
 * Every format's settings as set and whether the plan under review was read
 * under them, while reviewing, importing or imported: the same object for
 * as long as the settings as set, the settings the plan was read under and
 * whether a read again runs are the same, a choice made meanwhile included.
 */
const settingsAsSetOf = (state: Type): Option.Option<SettingsAsSet> => {
  const inside = insideOf(state)
  return Option.flatMap(planUnderReviewOf(inside.phase), (planUnderReview) => {
    const rereading = isReadingAgain(inside)
    const answers = settingsAsSetsFor(inside.settings, planUnderReview.settings)
    const answered = answers.get(rereading)
    if (answered !== undefined) return answered
    const answer = Option.some({
      settings: inside.settings,
      status: settingsStatusOfReview(reviewOfPlan(planUnderReview), rereading, inside.settings),
    })
    answers.set(rereading, answer)
    return answer
  })
}

/**
 * Why the last write did not end in an import, while reviewing after one
 * was sent; it stays through later choices, resets and reads again.
 */
const writeFailureOf = (state: Type): Option.Option<WriteFailure.Type> => {
  const { phase } = insideOf(state)
  return phase._tag === 'Reviewing' ? phase.writeFailure : Option.none()
}

/**
 * The keys of the records whose choice the last read again could not keep,
 * while reviewing, until the next choice, reset, read again or import;
 * empty in every other phase: one empty list whenever no choice is unkept,
 * so the same object across choices and settings changes.
 */
const choicesNotKeptOf = (state: Type): readonly RecordKey.Type[] => {
  const { phase } = insideOf(state)
  return phase._tag === 'Reviewing' ? phase.choicesNotKept : NO_CHOICES_NOT_KEPT
}

/** Each piece of work the state asks for, as the one `Option` {@link pendingWorkOf} answers for it. */
const pendingWorks = new WeakMap<Work.Type, Option.Option<Work.Type>>()

/**
 * The work the state asks for, under the generation it is started under;
 * `None` when it awaits none. The same object for as long as the state
 * awaits the same work, whatever else changes meanwhile, so the effect that
 * runs it depends on it alone.
 */
const pendingWorkOf = (state: Type): Option.Option<Work.Type> => {
  const { phase } = insideOf(state)
  if (phase._tag === 'Reviewing') return phase.readAgain
  return Option.match(awaitedWorkOf(phase), {
    onNone: () => Option.none(),
    onSome: (work) => {
      const pending = pendingWorks.get(work)
      if (pending !== undefined) return pending
      const answer = Option.some(work)
      pendingWorks.set(work, answer)
      return answer
    },
  })
}

export {
  apply,
  choicesNotKeptOf,
  filesReadOf,
  initial,
  pendingWorkOf,
  Phase,
  phaseOf,
  reviewOf,
  settingsAsSetOf,
  settingsOf,
  settingsStatusOf,
  writeFailureOf,
}
export type { FilesRead, SettingsAsSet, Type }
