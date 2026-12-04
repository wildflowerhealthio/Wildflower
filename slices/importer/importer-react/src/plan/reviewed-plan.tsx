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
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { type Data, Match, Option } from 'effect'
import type { JSX } from 'react'

import type { ImportActions } from '../use-import-machine.ts'
import { ImportCompleteNotice } from './import-complete-notice.tsx'
import { ImportPlanPage } from './import-plan-page.tsx'

/** A phase that holds a review: Reviewing, Writing or Done. */
type PhaseHoldingReview = Data.TaggedEnum.Value<
  ImportMachine.Phase,
  'Reviewing' | 'Writing' | 'Done'
>

/** The review `phase` holds. */
const reviewHeldBy = (phase: PhaseHoldingReview): Review =>
  Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({ reviewing }) => reviewing.review,
      Writing: ({ review }) => review,
      Done: ({ review }) => review,
    })
  )

interface ReviewedPlanProps {
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** The phase the import is at: Reviewing, Writing or Done. */
  readonly phase: PhaseHoldingReview
  /** The import's actions. */
  readonly actions: ImportActions
}

/**
 * The review `phase` holds, shown as the phase shows it: the import plan
 * page at Reviewing and Writing, the complete notice at Done.
 *
 * @remarks
 * It exists only while the phase holds a review, so it always has one to
 * show. The import's machine makes the review: the page resolves nothing.
 */
const ReviewedPlan = ({ settings, phase, actions }: ReviewedPlanProps): JSX.Element => {
  const review = reviewHeldBy(phase)
  return Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({
        reviewing: { choicesNotKept },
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
            readUnder: review.settings,
            isReadingAgain: Option.isSome(readAgain),
            lastReadAgainFailure,
          })}
          choicesNotKept={choicesNotKept.length}
          actions={actions}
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
            readUnder: review.settings,
            isReadingAgain: false,
            lastReadAgainFailure,
          })}
          choicesNotKept={0}
          actions={actions}
        />
      ),
      Done: () => <ImportCompleteNotice totals={review.totals} startOver={actions.startOver} />,
    })
  )
}

export { ReviewedPlan }
