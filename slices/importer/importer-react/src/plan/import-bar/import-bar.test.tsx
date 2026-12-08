import { cleanup, screen } from '@testing-library/react'
import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { ReadAgainFailure, SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Option } from 'effect'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../registry.ts'
import { renderInPlanContexts } from '../plan-contexts.test-helpers.tsx'
import {
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  reviewedPlanOf,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import {
  choicesNotKeptLine,
  GO_TO_RECORD_LABEL,
  importButtonLabel,
  NO_RECORDS_READ_SENTENCE,
  READING_AGAIN_MESSAGE,
  readySentence,
  settingsNotAppliedMessage,
  undecidedRecordLine,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import { ChoicesNotKeptLine } from './choices-not-kept-line.tsx'
import { ImportBar } from './import-bar.tsx'
import { SettingsNotAppliedNotice } from './settings-not-applied-notice.tsx'
import { WriteFailureNotice } from './write-failure-notice.tsx'

/**
 * Covers what the import bar shows: the line naming the first record with
 * no choice, the sentence and button of a plan ready to write, waiting
 * while the files are read again or the write is in flight, nothing to
 * import, and the lines above it, each only when it has something to say.
 */

/** A new Observation, suggested to be saved as new. */
const newObservation = PlanEntry.make(
  MatchedRecord.unmatched(
    incomingRecordOf(
      { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
      'Weight'
    )
  ),
  Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
)

const ready = reviewedPlanOf(planOfEntries([newObservation]))

/** Render the bar over `review`, the settings applied and the write not in flight, but for what is given. */
const renderBar = (
  review: Review,
  {
    importInFlight = false,
    settingsStatus = SettingsStatus.Applied(),
  }: { readonly importInFlight?: boolean; readonly settingsStatus?: SettingsStatus } = {}
): void => {
  renderInPlanContexts(
    <ImportBar review={review} importInFlight={importInFlight} settingsStatus={settingsStatus} />
  )
}

/** The Import button. */
const importButton = (review: Review): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: importButtonLabel(review.totals.overall),
  })

afterEach(cleanup)

describe('ImportBar', () => {
  it('names the first record with no choice while one has none, with Go to record and Import disabled', () => {
    const review = reviewedPlanOf(
      planOfEntries([
        needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
          probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
        ]),
      ])
    )

    renderBar(review)

    expect({
      line: screen.getByRole('status').textContent,
      goToRecord: screen.getByRole('button', { name: GO_TO_RECORD_LABEL }) !== null,
      importDisabled: importButton(review).disabled,
    }).toEqual({
      line: undecidedRecordLine({
        resourceType: 'Patient',
        title: 'Tyra Banks',
        fileTitle: 'a.har',
      }),
      goToRecord: true,
      importDisabled: true,
    })
  })

  it('says what the write does and lets it be sent, and waits while the files are read again or the write is in flight', () => {
    const cases = [
      {},
      { settingsStatus: SettingsStatus.ReadingAgain() },
      { importInFlight: true },
    ].map((over) => {
      renderBar(ready, over)
      const shown = {
        sentence: screen.getByRole('status').textContent,
        importDisabled: importButton(ready).disabled,
      }
      cleanup()
      return shown
    })

    expect(cases).toEqual([
      { sentence: readySentence(ready.totals.overall), importDisabled: false },
      { sentence: READING_AGAIN_MESSAGE, importDisabled: true },
      { sentence: readySentence(ready.totals.overall), importDisabled: true },
    ])
  })

  it('says no records were read when there is nothing to import, with no Import', () => {
    renderBar(reviewedPlanOf(planOfEntries([])))

    expect([screen.getByRole('status').textContent, screen.queryByRole('button')]).toEqual([
      NO_RECORDS_READ_SENTENCE,
      null,
    ])
  })
})

describe('the lines above the import bar', () => {
  it('say why the write failed, the settings not applied and the choices not kept, only when there are', () => {
    const failure = WriteFailure.Unanswered()
    const readAgainFailure = Option.some(ReadAgainFailure.ReadingFilesFailed())

    const { container } = renderInPlanContexts(
      <>
        <WriteFailureNotice failure={failure} />
        <SettingsNotAppliedNotice
          settingsStatus={SettingsStatus.NotApplied({ formats: ['har'], readAgainFailure })}
        />
        <ChoicesNotKeptLine choicesNotKept={2} />
      </>
    )
    const { container: none } = renderInPlanContexts(
      <>
        <SettingsNotAppliedNotice settingsStatus={SettingsStatus.Applied()} />
        <ChoicesNotKeptLine choicesNotKept={0} />
      </>
    )

    expect({
      said: [
        writeFailureMessage(failure),
        settingsNotAppliedMessage([formatRegistry.har.display.title], readAgainFailure),
        choicesNotKeptLine(2),
      ].map((text) => container.textContent.includes(text)),
      none: none.textContent,
    }).toEqual({ said: [true, true, true], none: '' })
  })
})
