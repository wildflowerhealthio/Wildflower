import { type Data, Option } from 'effect'

import * as WriteFailure from '../pipeline/8-write/write-failure.ts'
import { carryChoices } from '../pipeline/plan/carry-choices.ts'
import { differencesInPlan } from '../pipeline/plan/differences-in-plan.ts'
import * as ImportPlan from '../pipeline/plan/import-plan.ts'
import * as RecordChoice from '../pipeline/plan/record-choice.ts'
import type { FormatSettings } from '../registry.ts'
import * as ImportEvent from './import-event.ts'
import { HeldPhase, NO_CHOICES_NOT_KEPT, type ReadAgain } from './inside.ts'
import { type PlanUnderReview, revisedWith, writeToSendOf } from './review.ts'
import { formatsChangedBetween } from './settings-status.ts'
import * as Work from './work.ts'

/**
 * The phase part of an import's state: where the import is, moved on by the
 * person's events while the phase takes them, and by the reports of the
 * work it awaits.
 *
 * @packageDocumentation
 */

/** What a phase reads beside an event: the settings as the event leaves them, and the generation work it starts runs under. */
interface PhaseStep {
  readonly settings: FormatSettings
  readonly nextGeneration: number
}

type Reviewing = Data.TaggedEnum.Value<HeldPhase, 'Reviewing'>
type Importing = Data.TaggedEnum.Value<HeldPhase, 'Importing'>

/** `planUnderReview` under review, its last write's failure `writeFailure`, nothing read again or not kept. */
const reviewingSettled = (
  planUnderReview: PlanUnderReview,
  writeFailure: Option.Option<WriteFailure.Type>
): HeldPhase =>
  HeldPhase.Reviewing({
    planUnderReview,
    writeFailure,
    readAgain: Option.none(),
    choicesNotKept: NO_CHOICES_NOT_KEPT,
  })

/** `phase` moved on by `step` while it is reviewing, a read again under way or not; else `phase`. */
const whileReviewing = (phase: HeldPhase, step: (reviewing: Reviewing) => HeldPhase): HeldPhase =>
  phase._tag === 'Reviewing' ? step(phase) : phase

/**
 * `phase` moved on by `step` while it is reviewing and reading again under
 * `generation`; else `phase`, the report being of a read again overtaken.
 */
const whileReadingAgain = (
  phase: HeldPhase,
  generation: number,
  step: (reviewing: Reviewing, readAgain: ReadAgain) => HeldPhase
): HeldPhase =>
  whileReviewing(phase, (reviewing) =>
    reviewing.readAgain.pipe(
      Option.filter((readAgain) => readAgain.generation === generation),
      Option.match({ onNone: () => reviewing, onSome: (readAgain) => step(reviewing, readAgain) })
    )
  )

/** `phase` moved on by `step` while it is importing under `generation`; else `phase`. */
const whileImporting = (
  phase: HeldPhase,
  generation: number,
  step: (importing: Importing) => HeldPhase
): HeldPhase =>
  phase._tag === 'Importing' && phase.work.generation === generation ? step(phase) : phase

/**
 * `reviewing` with its plan revised by `revisePlan`: the reviewer's choice,
 * which clears the choices the last read again could not keep and keeps the
 * last write's failure.
 */
const revised = (
  reviewing: Reviewing,
  revisePlan: (plan: ImportPlan.Type) => ImportPlan.Type
): HeldPhase =>
  HeldPhase.Reviewing({
    ...reviewing,
    planUnderReview: revisedWith(reviewing.planUnderReview, revisePlan),
    choicesNotKept: NO_CHOICES_NOT_KEPT,
  })

/**
 * `reviewing` with the record under `key` merged into `existing`, taking the
 * fields that fill a gap in it; `reviewing` as it is when its plan no longer
 * holds a record under `key`.
 */
const mergedIntoPicked = (
  reviewing: Reviewing,
  { key, existing }: Data.TaggedEnum.Value<ImportEvent.Type, 'ExistingRecordPicked'>
): HeldPhase => {
  const { plan } = reviewing.planUnderReview
  return differencesInPlan(plan, key, existing).pipe(
    Option.match({
      onNone: () => reviewing,
      onSome: ({ differences }) =>
        revised(reviewing, (revising) =>
          ImportPlan.choose(revising, [key], RecordChoice.mergeFillingGaps(existing, differences))
        ),
    })
  )
}

/**
 * `reviewing` reading its batch again under `settings`, under
 * `nextGeneration`: every format whose settings differ from those the
 * review was read under, the whole batch planned again. A read again under
 * way is overtaken, and the choices the last one could not keep are
 * cleared.
 */
const readingAgain = (reviewing: Reviewing, { settings, nextGeneration }: PhaseStep): HeldPhase => {
  const { batchCopies, settings: readUnder } = reviewing.planUnderReview
  return HeldPhase.Reviewing({
    ...reviewing,
    readAgain: Option.some(
      Work.ReadFormatsAgain({
        generation: nextGeneration,
        batchCopies,
        formats: formatsChangedBetween(readUnder, settings),
        settings,
      })
    ),
    choicesNotKept: NO_CHOICES_NOT_KEPT,
  })
}

/**
 * `reviewing`'s choices carried onto `plan`, its batch as read again under
 * `readAgain`'s settings, the plan under review as it is now: a choice made
 * while the read ran is kept, and the keys of the choices not carried are
 * kept as the choices not kept.
 */
const readAgainLanded = (
  reviewing: Reviewing,
  readAgain: ReadAgain,
  { batchCopies, plan }: Data.TaggedEnum.Value<ImportEvent.Type, 'ReadAgainLanded'>
): HeldPhase => {
  const carried = carryChoices(reviewing.planUnderReview.plan, plan)
  return HeldPhase.Reviewing({
    ...reviewing,
    planUnderReview: {
      batchCopies,
      settings: readAgain.settings,
      readAt: reviewing.planUnderReview.readAt,
      plan: carried.plan,
    },
    readAgain: Option.none(),
    choicesNotKept: carried.notCarried.length === 0 ? NO_CHOICES_NOT_KEPT : carried.notCarried,
  })
}

/** `reviewing` importing its write under `generation`, when nothing is read again and its write is ready and not empty. */
const importingIfReady = (reviewing: Reviewing, { nextGeneration }: PhaseStep): HeldPhase =>
  Option.isSome(reviewing.readAgain)
    ? reviewing
    : Option.match(writeToSendOf(reviewing.planUnderReview), {
        onNone: () => reviewing,
        onSome: ({ resources }) =>
          HeldPhase.Importing({
            planUnderReview: reviewing.planUnderReview,
            work: Work.SendWrite({ generation: nextGeneration, resources }),
          }),
      })

/** `importing` after its write was answered with `outcomes`: imported when every entry was accepted, else back under review with why not. */
const writeAnswered = (
  { planUnderReview }: Importing,
  { outcomes }: Data.TaggedEnum.Value<ImportEvent.Type, 'WriteAnswered'>
): HeldPhase =>
  WriteFailure.fromOutcomes(outcomes).pipe(
    Option.match({
      onNone: () => HeldPhase.Imported({ planUnderReview }),
      onSome: (failure) => reviewingSettled(planUnderReview, Option.some(failure)),
    })
  )

/**
 * `phase` after `event`: the person's events are taken in the phases that
 * take them, and a work report only while `phase` awaits that work under
 * the report's generation, so a report a later event overtook changes
 * nothing. `phase` itself when nothing changes.
 */
const applyToPhase = (phase: HeldPhase, event: ImportEvent.Type, step: PhaseStep): HeldPhase =>
  ImportEvent.match(event, {
    FilesPicked: ({ picks }) =>
      picks.length === 0
        ? phase
        : HeldPhase.Reading({
            work: Work.ReadPicks({
              generation: step.nextGeneration,
              picks,
              settings: step.settings,
            }),
          }),
    SettingsChanged: () => whileReviewing(phase, (reviewing) => readingAgain(reviewing, step)),
    ReadAgainAsked: () => whileReviewing(phase, (reviewing) => readingAgain(reviewing, step)),
    ChoiceMade: ({ keys, choice }) =>
      whileReviewing(phase, (reviewing) =>
        revised(reviewing, (plan) => ImportPlan.choose(plan, keys, choice))
      ),
    ChoicesReset: ({ keys }) =>
      whileReviewing(phase, (reviewing) =>
        revised(reviewing, (plan) => ImportPlan.reset(plan, keys))
      ),
    ExistingRecordPicked: (picked) =>
      whileReviewing(phase, (reviewing) => mergedIntoPicked(reviewing, picked)),
    ImportAsked: () => whileReviewing(phase, (reviewing) => importingIfReady(reviewing, step)),
    StartedOver: () => (phase._tag === 'ChoosingFiles' ? phase : HeldPhase.ChoosingFiles()),
    ReadLanded: ({ generation, batchCopies, plan, readAt }) =>
      phase._tag === 'Reading' && phase.work.generation === generation
        ? reviewingSettled(
            { batchCopies, settings: phase.work.settings, plan, readAt },
            Option.none()
          )
        : phase,
    ReadFailed: ({ generation }) =>
      phase._tag === 'Reading' && phase.work.generation === generation
        ? HeldPhase.ReadFailed()
        : phase,
    ReadAgainLanded: (landed) =>
      whileReadingAgain(phase, landed.generation, (reviewing, readAgain) =>
        readAgainLanded(reviewing, readAgain, landed)
      ),
    ReadAgainFailed: ({ generation }) =>
      whileReadingAgain(phase, generation, (reviewing) =>
        HeldPhase.Reviewing({ ...reviewing, readAgain: Option.none() })
      ),
    WriteAnswered: (answered) =>
      whileImporting(phase, answered.generation, (importing) => writeAnswered(importing, answered)),
    WriteUnanswered: ({ generation }) =>
      whileImporting(phase, generation, ({ planUnderReview }) =>
        reviewingSettled(planUnderReview, Option.some(WriteFailure.Unanswered()))
      ),
  })

export { applyToPhase }
