/**
 * The phase part of an import's reducer. The person's events move the
 * phase on in the phases that take them. The reports of work move it on
 * while it awaits that work.
 *
 * @packageDocumentation
 */
import { type Data, Option } from 'effect'

import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { chooseExisting } from '../pipeline/plan/choose-existing.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import { keepChoices } from '../pipeline/plan/keep-choices.ts'
import type { FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import { Phase } from './phase.ts'
import { type PlanUnderReview, reviewOf, writeToSendOf } from './review.ts'
import { formatsChangedBetween } from './settings-status.ts'
import * as Work from './work.ts'

/**
 * What work an event starts is started with: the settings as the event
 * leaves them, and the generation of the state the event leaves.
 */
interface WorkStart {
  readonly settings: FormatSettings
  readonly generation: number
}

type Reading = Data.TaggedEnum.Value<Phase, 'Reading'>
type Reviewing = Data.TaggedEnum.Value<Phase, 'Reviewing'>
type Importing = Data.TaggedEnum.Value<Phase, 'Importing'>

/** `planUnderReview` under review, with the last write's failure `writeFailure`, nothing read again or not kept. */
const reviewingSettled = (
  planUnderReview: PlanUnderReview,
  writeFailure: Option.Option<WriteFailure.Type>
): Phase =>
  Phase.Reviewing({
    planUnderReview,
    writeFailure,
    readAgain: Option.none(),
    choicesNotKept: [],
  })

/** `phase` moved on by `step` while it is reading under `generation`; else `phase`. */
const whileReading = (phase: Phase, generation: number, step: (reading: Reading) => Phase): Phase =>
  phase._tag === 'Reading' && phase.work.generation === generation ? step(phase) : phase

/** `phase` moved on by `step` while it is reviewing, a read again under way or not; else `phase`. */
const whileReviewing = (phase: Phase, step: (reviewing: Reviewing) => Phase): Phase =>
  phase._tag === 'Reviewing' ? step(phase) : phase

/**
 * `phase` moved on by `step` while it is reviewing and reading again under
 * `generation`. Else `phase`: the report is of a read again overtaken.
 */
const whileReadingAgain = (
  phase: Phase,
  generation: number,
  step: (reviewing: Reviewing, readAgain: Work.ReadFormatsAgain) => Phase
): Phase =>
  whileReviewing(phase, (reviewing) =>
    reviewing.readAgain.pipe(
      Option.filter((readAgain) => readAgain.generation === generation),
      Option.match({ onNone: () => reviewing, onSome: (readAgain) => step(reviewing, readAgain) })
    )
  )

/** `phase` moved on by `step` while it is importing under `generation`; else `phase`. */
const whileImporting = (
  phase: Phase,
  generation: number,
  step: (importing: Importing) => Phase
): Phase =>
  phase._tag === 'Importing' && phase.work.generation === generation ? step(phase) : phase

/**
 * `reviewing` with `plan` under review in place of its plan: a choice of
 * the reviewer. It clears the choices the last read again could not keep.
 * It keeps the last write's failure.
 */
const revised = (reviewing: Reviewing, plan: ImportPlan.Type): Phase =>
  Phase.Reviewing({
    ...reviewing,
    planUnderReview: { ...reviewing.planUnderReview, plan },
    choicesNotKept: [],
  })

/**
 * `reviewing` with the record under `key` merged into `existing`
 * (`chooseExisting`). `reviewing` as it is when its plan holds no record
 * under `key`.
 */
const mergedIntoPicked = (
  reviewing: Reviewing,
  { key, existing }: Data.TaggedEnum.Value<ImportEvent.Type, 'ExistingRecordPicked'>
): Phase =>
  chooseExisting(reviewing.planUnderReview.plan, key, existing).pipe(
    Option.match({ onNone: () => reviewing, onSome: (plan) => revised(reviewing, plan) })
  )

/**
 * `reviewing` reading its batch again under `settings`, under
 * `generation`. The read again reads every format whose settings differ
 * from those the plan was read under, and plans the whole batch again. It
 * overtakes a read again under way. It clears the choices the last read
 * again could not keep.
 */
const readingAgain = (reviewing: Reviewing, { settings, generation }: WorkStart): Phase => {
  const { batchCopies, settings: readUnder } = reviewing.planUnderReview
  return Phase.Reviewing({
    ...reviewing,
    readAgain: Option.some(
      Work.ReadFormatsAgain({
        generation,
        batchCopies,
        formats: formatsChangedBetween(readUnder, settings),
        settings,
      })
    ),
    choicesNotKept: [],
  })
}

/**
 * `reviewing` once `readAgain` landed as `batchCopies` and `plan`.
 *
 * - The plan under review is `plan`, read under `readAgain`'s settings.
 * - The reviewer's choices on the plan under review are kept on `plan`.
 *   A choice made while the read ran is kept too.
 * - A choice for a record `plan` holds no entry for is not kept. Its key
 *   is among the choices not kept.
 * - The plan keeps the instant the files were first read.
 */
const readAgainLanded = (
  reviewing: Reviewing,
  readAgain: Work.ReadFormatsAgain,
  { batchCopies, plan }: Data.TaggedEnum.Value<ImportEvent.Type, 'ReadAgainLanded'>
): Phase => {
  const kept = keepChoices({ from: reviewing.planUnderReview.plan, onto: plan })
  return Phase.Reviewing({
    ...reviewing,
    planUnderReview: {
      batchCopies,
      settings: readAgain.settings,
      readAt: reviewing.planUnderReview.readAt,
      plan: kept.plan,
    },
    readAgain: Option.none(),
    choicesNotKept: kept.keysNoLongerInPlan,
  })
}

/**
 * `reviewing` after Import was asked. It imports the write under
 * `generation` when nothing is read again and the write is ready and not
 * empty. Else it is `reviewing`. This is the one place the reducer
 * resolves the plan (`reviewOf`).
 */
const importAsked = (reviewing: Reviewing, { generation }: WorkStart): Phase =>
  Option.isSome(reviewing.readAgain)
    ? reviewing
    : Option.match(writeToSendOf(reviewOf(reviewing.planUnderReview)), {
        onNone: () => reviewing,
        onSome: ({ resources }) =>
          Phase.Importing({
            planUnderReview: reviewing.planUnderReview,
            work: Work.SendWrite({ generation, resources }),
          }),
      })

/**
 * `importing` after its write was answered with `outcomes`. Imported when
 * the server accepted every entry. Else back under review, with why not.
 */
const writeAnswered = (
  { planUnderReview }: Importing,
  { outcomes }: Data.TaggedEnum.Value<ImportEvent.Type, 'WriteAnswered'>
): Phase =>
  WriteFailure.fromOutcomes(outcomes).pipe(
    Option.match({
      onNone: () => Phase.Imported({ planUnderReview }),
      onSome: (failure) => reviewingSettled(planUnderReview, Option.some(failure)),
    })
  )

/**
 * `phase` after `event`, or `phase` itself when nothing changes. The
 * person's events are taken in the phases that take them. A report of work
 * is taken only while `phase` awaits that work under the report's
 * generation. Work the event starts is started with `start`.
 */
const applyToPhase = (phase: Phase, event: ImportEvent.Type, start: WorkStart): Phase =>
  ImportEvent.match(event, {
    FilesPicked: ({ picks }) =>
      picks.length === 0
        ? phase
        : Phase.Reading({
            work: Work.ReadPicks({
              generation: start.generation,
              picks,
              settings: start.settings,
            }),
          }),
    SettingsChanged: () => whileReviewing(phase, (reviewing) => readingAgain(reviewing, start)),
    ReadAgainAsked: () => whileReviewing(phase, (reviewing) => readingAgain(reviewing, start)),
    ChoiceMade: ({ keys, choice }) =>
      whileReviewing(phase, (reviewing) =>
        revised(reviewing, ImportPlan.choose(reviewing.planUnderReview.plan, keys, choice))
      ),
    ChoicesReset: ({ keys }) =>
      whileReviewing(phase, (reviewing) =>
        revised(reviewing, ImportPlan.reset(reviewing.planUnderReview.plan, keys))
      ),
    ExistingRecordPicked: (picked) =>
      whileReviewing(phase, (reviewing) => mergedIntoPicked(reviewing, picked)),
    ImportAsked: () => whileReviewing(phase, (reviewing) => importAsked(reviewing, start)),
    StartedOver: () => (phase._tag === 'ChoosingFiles' ? phase : Phase.ChoosingFiles()),
    ReadLanded: ({ generation, batchCopies, plan, readAt }) =>
      whileReading(phase, generation, ({ work }) =>
        reviewingSettled({ batchCopies, settings: work.settings, readAt, plan }, Option.none())
      ),
    ReadFailed: ({ generation }) => whileReading(phase, generation, () => Phase.ReadFailed()),
    ReadAgainLanded: (landed) =>
      whileReadingAgain(phase, landed.generation, (reviewing, readAgain) =>
        readAgainLanded(reviewing, readAgain, landed)
      ),
    ReadAgainFailed: ({ generation }) =>
      whileReadingAgain(phase, generation, (reviewing) =>
        Phase.Reviewing({ ...reviewing, readAgain: Option.none() })
      ),
    WriteAnswered: (answered) =>
      whileImporting(phase, answered.generation, (importing) => writeAnswered(importing, answered)),
    WriteUnanswered: ({ generation }) =>
      whileImporting(phase, generation, ({ planUnderReview }) =>
        reviewingSettled(planUnderReview, Option.some(WriteFailure.Unanswered()))
      ),
  })

export { applyToPhase }
