/**
 * The planned batch on screen: under review, its write sent, or written.
 *
 * @packageDocumentation
 */
import { type FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import {
  type ImportMachine,
  settingsStatusOf,
} from '@wildflowerhealthio/importer-core/import-machine'
import { type Data, Match, Option } from 'effect'
import type { JSX } from 'react'

import { ImportPlanPage } from './import-plan-page.tsx'
import { WriteCompleteNotice } from './write-complete-notice.tsx'

/** A phase that holds a review: Reviewing, Writing or Done. */
type PhaseHoldingReview = Data.TaggedEnum.Value<
  ImportMachine.Phase,
  'Reviewing' | 'Writing' | 'Done'
>

interface ReviewedPlanProps {
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** The phase the import is at: Reviewing, Writing or Done. */
  readonly phase: PhaseHoldingReview
  /** The complete notice's Import more files, at Done. */
  readonly onImportMoreFiles: () => void
}

/**
 * The review `phase` holds, shown as the phase shows it: the import plan
 * page at Reviewing and Writing, the complete notice at Done.
 *
 * @remarks
 * It exists only while the phase holds a review, so it always has one to
 * show. The import's machine makes the review: the page resolves nothing.
 * The components under it that call the import's actions read them with
 * `useImportActions`, so the screen provides them above it.
 */
const ReviewedPlan = ({ settings, phase, onImportMoreFiles }: ReviewedPlanProps): JSX.Element =>
  Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({
        reviewing: { review, choicesNotKept, editsNotKept },
        readAgain,
        lastReadAgainFailure,
        lastWriteFailure,
      }) => (
        <ImportPlanPage
          review={review}
          writeFailure={lastWriteFailure}
          writeInFlight={false}
          settings={settings}
          settingsStatus={settingsStatusOf({
            asSet: settings,
            readUnder: review.settings,
            isReadingAgain: Option.isSome(readAgain),
            lastReadAgainFailure,
          })}
          choicesNotKept={choicesNotKept.length}
          editsNotKept={editsNotKept.length}
        />
      ),
      Writing: ({ review, lastReadAgainFailure }) => (
        <ImportPlanPage
          review={review}
          writeFailure={Option.none()}
          writeInFlight
          settings={settings}
          settingsStatus={settingsStatusOf({
            asSet: settings,
            readUnder: review.settings,
            isReadingAgain: false,
            lastReadAgainFailure,
          })}
          choicesNotKept={0}
          editsNotKept={0}
        />
      ),
      Done: ({ review }) => (
        <WriteCompleteNotice totals={review.totals} onImportMoreFiles={onImportMoreFiles} />
      ),
    })
  )

export { ReviewedPlan }
export type { PhaseHoldingReview }
