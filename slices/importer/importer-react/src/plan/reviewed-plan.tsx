/**
 * The plan under review on screen: reviewing it, writing it, or written.
 *
 * @packageDocumentation
 */
import {
  type FormatSettings,
  type ImportState,
  reviewOf,
  settingsStatusOf,
} from '@wildflowerhealthio/importer-core'
import { type Data, Match, Option } from 'effect'
import { type JSX, useMemo } from 'react'

import { ImportCompleteNotice } from './import-complete-notice.tsx'
import { ImportPlanPage } from './import-plan-page.tsx'
import type { ImportPlanActions } from './use-import-plan-page.ts'

/** A phase that holds a plan under review. */
type ShowingPlan = Data.TaggedEnum.Value<ImportState.Phase, 'Reviewing' | 'Importing' | 'Imported'>

interface ReviewedPlanProps {
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** Where the import is: reviewing, importing or imported. */
  readonly phase: ShowingPlan
  /** The page's actions. */
  readonly actions: ImportPlanActions
}

/**
 * The review of `phase`'s plan under review, shown as the phase shows it:
 * the import plan page while reviewing or importing, the complete notice
 * once imported.
 *
 * @remarks
 * It exists only while the state holds a plan under review, so it always
 * has one to review. It builds the review with `reviewOf` under `useMemo`,
 * keyed on the plan under review. The state holds the same plan under
 * review until the plan or its read changes. The screen renders this one
 * component for all three phases, so the memo stays from reviewing to
 * importing to imported. So the page resolves the plan once per plan under
 * review, however often it renders.
 */
const ReviewedPlan = ({ settings, phase, actions }: ReviewedPlanProps): JSX.Element => {
  const review = useMemo(() => reviewOf(phase.planUnderReview), [phase.planUnderReview])
  const pageActions = {
    onChoose: actions.choose,
    onChooseExisting: actions.chooseExisting,
    onReset: actions.reset,
    onApplySettings: actions.applySettings,
    onApplySettingsAgain: actions.applySettingsAgain,
    onImport: actions.importPlan,
    onCancel: actions.startOver,
  }
  return Match.value(phase).pipe(
    Match.tag('Reviewing', (reviewing) => (
      <ImportPlanPage
        review={review}
        writeFailure={reviewing.writeFailure}
        importing={false}
        settings={settings}
        settingsStatus={settingsStatusOf(settings, reviewing)}
        choicesNotKept={reviewing.choicesNotKept.length}
        {...pageActions}
      />
    )),
    Match.tag('Importing', (importing) => (
      <ImportPlanPage
        review={review}
        writeFailure={Option.none()}
        importing
        settings={settings}
        settingsStatus={settingsStatusOf(settings, importing)}
        choicesNotKept={0}
        {...pageActions}
      />
    )),
    Match.tag('Imported', () => (
      <ImportCompleteNotice totals={review.totals} onImportMore={actions.startOver} />
    )),
    Match.exhaustive
  )
}

export { ReviewedPlan }
