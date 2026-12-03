/**
 * The planned batch on screen: under review, its write sent, or written.
 *
 * @packageDocumentation
 */
import { type PlannedBatch } from '@wildflowerhealthio/importer-core/domain'
import { type FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import {
  type ImportMachine,
  settingsStatusOf,
} from '@wildflowerhealthio/importer-core/import-machine'
import { reviewOf } from '@wildflowerhealthio/importer-core/review'
import { type Data, Match, Option } from 'effect'
import { type JSX, useMemo } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { ImportCompleteNotice } from './import-complete-notice.tsx'
import { ImportPlanPage } from './import-plan-page.tsx'

/** A phase that holds a planned batch: Reviewing, Writing or Done. */
type HoldingPlannedBatch = Data.TaggedEnum.Value<
  ImportMachine.Phase,
  'Reviewing' | 'Writing' | 'Done'
>

/** The planned batch `phase` holds. */
const plannedBatchOf = (phase: HoldingPlannedBatch): PlannedBatch =>
  Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({ review }) => review.plannedBatch,
      Writing: ({ plannedBatch }) => plannedBatch,
      Done: ({ plannedBatch }) => plannedBatch,
    })
  )

interface ReviewedPlanProps {
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** The phase the import is at: Reviewing, Writing or Done. */
  readonly phase: HoldingPlannedBatch
  /** The import's actions. */
  readonly actions: ImportActions
}

/**
 * The review of `phase`'s planned batch, shown as the phase shows it: the
 * import plan page at Reviewing and Writing, the complete notice at Done.
 *
 * @remarks
 * It exists only while the phase holds a planned batch, so it always has
 * one to review. It builds the review with `reviewOf` under `useMemo`,
 * keyed on the planned batch. The state holds the same planned batch until
 * a choice or a read again gives a new one. The screen renders this one
 * component for all three phases, so the memo stays from Reviewing to
 * Writing to Done. So the page resolves a plan once per planned batch,
 * however often it renders.
 */
const ReviewedPlan = ({ settings, phase, actions }: ReviewedPlanProps): JSX.Element => {
  const plannedBatch = plannedBatchOf(phase)
  const review = useMemo(() => reviewOf(plannedBatch), [plannedBatch])
  const pageActions = {
    onChoose: actions.makeChoice,
    onChooseExisting: actions.pickExistingRecord,
    onReset: actions.resetChoices,
    onApplySettings: actions.changeSettings,
    onApplySettingsAgain: actions.askToReadAgain,
    onImport: actions.askToImport,
    onCancel: actions.startOver,
  }
  return Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({
        review: { choicesNotKept },
        readAgain,
        lastReadAgainFailure,
        lastWriteFailure,
      }) => (
        <ImportPlanPage
          review={review}
          writeFailure={lastWriteFailure}
          importing={false}
          settings={settings}
          settingsStatus={settingsStatusOf({
            asSet: settings,
            readUnder: plannedBatch.settings,
            isReadingAgain: Option.isSome(readAgain),
            lastReadAgainFailure,
          })}
          choicesNotKept={choicesNotKept.length}
          {...pageActions}
        />
      ),
      Writing: ({ lastReadAgainFailure }) => (
        <ImportPlanPage
          review={review}
          writeFailure={Option.none()}
          importing
          settings={settings}
          settingsStatus={settingsStatusOf({
            asSet: settings,
            readUnder: plannedBatch.settings,
            isReadingAgain: false,
            lastReadAgainFailure,
          })}
          choicesNotKept={0}
          {...pageActions}
        />
      ),
      Done: () => <ImportCompleteNotice totals={review.totals} onImportMore={actions.startOver} />,
    })
  )
}

export { ReviewedPlan }
