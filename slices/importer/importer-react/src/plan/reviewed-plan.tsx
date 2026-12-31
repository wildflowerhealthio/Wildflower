/**
 * The planned batch on screen: under review, its write sent, or written.
 *
 * @packageDocumentation
 */
import {
  type ImportMachine,
  settingsStatusOf,
} from '@wildflowerhealthio/importer-core/import-machine'
import { type Data, Match, Option } from 'effect'
import type { JSX } from 'react'

import { ImportPlanPage } from './import-plan-page.tsx'
import { WriteCompleteNotice } from './write-complete-notice.tsx'
import { WriteInFlightContext } from './write-in-flight-context.ts'

/** A phase that holds a review: Reviewing, Writing or Done. */
type PhaseHoldingReview = Data.TaggedEnum.Value<
  ImportMachine.State,
  'Reviewing' | 'Writing' | 'Done'
>

interface ReviewedPlanProps {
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
 * `useImportActions`, so the screen provides them above it. It provides
 * whether the write is in flight (`WriteInFlightContext`), true at
 * Writing, to the components under the page that read it with
 * `useWriteInFlight`. At Writing the page still says the choices and
 * edits the last read again did not carry over, from the Review machine's
 * state the write was asked from.
 */
const ReviewedPlan = ({ phase, onImportMoreFiles }: ReviewedPlanProps): JSX.Element =>
  Match.value(phase).pipe(
    Match.tagsExhaustive({
      Reviewing: ({
        reviewing: { review, choicesNotCarriedOver, editsNotCarriedOver },
        requestedSettings,
        readAgain,
        lastReadAgainFailure,
        lastWriteFailure,
      }) => (
        <WriteInFlightContext value={false}>
          <ImportPlanPage
            review={review}
            writeFailure={lastWriteFailure}
            requestedSettings={requestedSettings}
            settingsStatus={settingsStatusOf({
              requestedSettings,
              fileSets: review.fileSets,
              isReadingAgain: Option.isSome(readAgain),
              lastReadAgainFailure,
            })}
            choicesNotCarriedOver={choicesNotCarriedOver.length}
            editsNotCarriedOver={editsNotCarriedOver.length}
          />
        </WriteInFlightContext>
      ),
      Writing: ({
        reviewing: { review, choicesNotCarriedOver, editsNotCarriedOver },
        requestedSettings,
        lastReadAgainFailure,
      }) => (
        <WriteInFlightContext value>
          <ImportPlanPage
            review={review}
            writeFailure={Option.none()}
            requestedSettings={requestedSettings}
            settingsStatus={settingsStatusOf({
              requestedSettings,
              fileSets: review.fileSets,
              isReadingAgain: false,
              lastReadAgainFailure,
            })}
            choicesNotCarriedOver={choicesNotCarriedOver.length}
            editsNotCarriedOver={editsNotCarriedOver.length}
          />
        </WriteInFlightContext>
      ),
      Done: ({ reviewing: { review } }) => (
        <WriteCompleteNotice
          totals={review.totals}
          batch={review}
          onImportMoreFiles={onImportMoreFiles}
        />
      ),
    })
  )

export { ReviewedPlan }
