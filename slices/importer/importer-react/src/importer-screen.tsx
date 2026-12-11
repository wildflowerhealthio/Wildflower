import type { ImportMachine } from '@wildflowerhealthio/importer-core/import-machine'
import { ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import { useValueChangeEffect } from '@wildflowerhealthio/react-kitchen-sink'
import { StepIndicator } from '@wildflowerhealthio/react-tundraish'
import { type Data, Match, Option } from 'effect'
import { type JSX, useRef, useState } from 'react'

import {
  CHOOSE_FILES_STEP_LABEL,
  IMPORT_STEP_LABEL,
  PLAN_STEP_LABEL,
  STEPS_LABEL,
} from './importer-screen-text.ts'
import { ImportActionsProvider } from './plan/import-actions-provider.tsx'
import { type PhaseHoldingReview, ReviewedPlan } from './plan/reviewed-plan.tsx'
import {
  ImportFilePicker,
  type ReadStatus,
} from './sources/import-file-picker/import-file-picker.tsx'
import * as StagedBatch from './sources/staged-batch.ts'
import { useImportMachine } from './use-import-machine.ts'
import styles from './importer-screen.module.css'

/**
 * The whole importer flow, top to bottom: choose files, read them into an
 * import plan against the existing records, review the plan, and write it as
 * one transaction.
 *
 * @remarks
 * The screen is the opt-in seam made visible: reading and planning only
 * search and read, and only the explicit Import writes. The slice owns every
 * level of this flow rather than the host app: an app mounts only this
 * screen. Mount it inside the host's router and `QueryClientProvider` — the
 * authed runner and the FHIR client both come from router context via
 * `fhir-r4-react`.
 *
 * @packageDocumentation
 */

/** The step of the import a reader is on, which the step indicator marks. */
type ImportStep = 'ChooseFiles' | 'Plan' | 'Import'

/** The step each phase is a part of. */
const stepOf: (phase: ImportMachine.State) => ImportStep = Match.type<ImportMachine.State>().pipe(
  Match.tagsExhaustive({
    Picking: (): ImportStep => 'ChooseFiles',
    Planning: (): ImportStep => 'ChooseFiles',
    Failed: (): ImportStep => 'ChooseFiles',
    Reviewing: (): ImportStep => 'Plan',
    Writing: (): ImportStep => 'Import',
    Done: (): ImportStep => 'Import',
  })
)

/**
 * Whether the phase is the plan come back from a write that failed: its
 * write failure notice takes focus as it mounts, so the step does not.
 */
const isBackFromFailedWrite = (phase: ImportMachine.State): boolean =>
  phase._tag === 'Reviewing' && Option.isSome(phase.lastWriteFailure)

/** A phase that shows Choose files: Picking, Planning or Failed. */
type PhaseChoosingFiles = Data.TaggedEnum.Value<
  ImportMachine.State,
  'Picking' | 'Planning' | 'Failed'
>

/** Where the read of the batch is at a phase that shows Choose files. */
const readStatusOf: (phase: PhaseChoosingFiles) => ReadStatus =
  Match.type<PhaseChoosingFiles>().pipe(
    Match.tagsExhaustive({
      Picking: (): ReadStatus => 'NotAsked',
      Planning: (): ReadStatus => 'Reading',
      Failed: (): ReadStatus => 'Failed',
    })
  )

/**
 * The Review machine at the review a phase that holds one holds:
 * Reviewing's own, and at Writing and Done the machine back at the review
 * sent or written (`ReviewMachine.resumeReviewing`).
 */
const reviewingOf: (phase: PhaseHoldingReview) => ReviewMachine.State =
  Match.type<PhaseHoldingReview>().pipe(
    Match.tagsExhaustive({
      Reviewing: ({ reviewing }) => reviewing,
      Writing: ({ review }) => ReviewMachine.resumeReviewing(review),
      Done: ({ review }) => ReviewMachine.resumeReviewing(review),
    })
  )

/**
 * The importer flow. Takes no props — it reads everything from router context.
 *
 * @remarks
 * It holds the staged batch, so the batch outlives the picker: Cancel
 * import, which starts over, comes back to the batch that was read, and
 * Import more files, after a write, empties it before starting over.
 *
 * Above every phase it shows the step indicator, marking the step the
 * phase is a part of (`stepOf`). When the step changes, focus moves to the
 * current step, scrolled into view, so a screen reader announces it ("2
 * Plan") and focus is not left on a control the change took away (Continue,
 * Import). Back at the plan from a write that failed, the write failure
 * notice takes focus instead. A failed read stays at Choose files, so focus
 * stays where it was. Under that it shows the phase: the picker
 * at Picking, Planning (its batch being read) and Failed (its read
 * failed); the planned batch at
 * Reviewing, Writing and Done, under the import's actions
 * (`ImportActionsProvider`): those `useImportMachine` returns, the choice
 * actions asking first when a change removes edits of the plan under
 * review. They are one object while the authed runner and the query client
 * stay the same, so a render of the screen gives a memoised row or card
 * nothing new.
 */
const ImporterScreen = (): JSX.Element => {
  const { state, actions } = useImportMachine()
  const step = stepOf(state)
  const currentStepRef = useRef<HTMLLIElement>(null)
  useValueChangeEffect(step, () => {
    if (isBackFromFailedWrite(state)) return
    currentStepRef.current?.focus()
  })
  const [stagedBatch, setStagedBatch] = useState<StagedBatch.Type>(StagedBatch.empty)
  const handleImportMoreFiles = (): void => {
    setStagedBatch(StagedBatch.empty)
    actions.startOver()
  }
  const body = Match.value(state).pipe(
    Match.tag('Picking', 'Planning', 'Failed', (phase) => (
      <ImportFilePicker
        batch={stagedBatch}
        applyBatchChange={setStagedBatch}
        readStatus={readStatusOf(phase)}
        onContinue={actions.pickFiles}
      />
    )),
    Match.tag('Reviewing', 'Writing', 'Done', (phase) => (
      <ImportActionsProvider actions={actions} reviewing={reviewingOf(phase)}>
        <ReviewedPlan phase={phase} onImportMoreFiles={handleImportMoreFiles} />
      </ImportActionsProvider>
    )),
    Match.exhaustive
  )
  return (
    <div className={styles['importer-screen']}>
      <StepIndicator
        aria-label={STEPS_LABEL}
        steps={[
          { value: 'ChooseFiles', label: CHOOSE_FILES_STEP_LABEL },
          { value: 'Plan', label: PLAN_STEP_LABEL },
          { value: 'Import', label: IMPORT_STEP_LABEL },
        ]}
        current={step}
        currentStepRef={currentStepRef}
      />
      {body}
    </div>
  )
}

export { ImporterScreen }
