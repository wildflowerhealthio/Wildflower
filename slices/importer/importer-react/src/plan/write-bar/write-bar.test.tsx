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
  IMPORTING_LABEL,
  writeButtonLabel,
  NO_RECORDS_READ_SENTENCE,
  READING_AGAIN_MESSAGE,
  readySentence,
  settingsNotAppliedMessage,
  needsADecisionLabel,
  undecidedRecordLine,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import { ChoicesNotKeptLine } from './choices-not-kept-line.tsx'
import { SettingsNotAppliedNotice } from './settings-not-applied-notice.tsx'
import { WriteBar } from './write-bar.tsx'
import { WriteFailureNotice } from './write-failure-notice.tsx'

/**
 * Covers what the write bar shows: the line naming the first record with
 * no choice, the sentence and button of a plan ready to write, waiting
 * while the files are read again and busy while the write is in flight,
 * nothing to import, and the lines above it, each only when it has
 * something to say.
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
    writeInFlight = false,
    settingsStatus = SettingsStatus.Applied(),
  }: { readonly writeInFlight?: boolean; readonly settingsStatus?: SettingsStatus } = {}
): void => {
  renderInPlanContexts(
    <WriteBar review={review} writeInFlight={writeInFlight} settingsStatus={settingsStatus} />
  )
}

/** The Import button. */
const writeButton = (review: Review): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: writeButtonLabel(review.totals.overall),
  })

afterEach(cleanup)

describe('WriteBar', () => {
  it('names the first record with no choice while one has none, with how many need a decision and Import disabled and described by it', () => {
    const review = reviewedPlanOf(
      planOfEntries([
        needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
          probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
        ]),
      ])
    )

    renderBar(review)

    const line = screen.getByRole('status')
    expect({
      line: line.textContent,
      goToRecord: screen.getByRole('button', { name: needsADecisionLabel(1) }) !== null,
      writeDisabled: writeButton(review).disabled,
      describedByLine: writeButton(review).getAttribute('aria-describedby') === line.id,
    }).toEqual({
      line: undecidedRecordLine({
        resourceType: 'Patient',
        title: 'Tyra Banks',
        fileTitle: 'a.har',
      }),
      goToRecord: true,
      writeDisabled: true,
      describedByLine: true,
    })
  })

  it('says what the write does and lets it be sent, and waits while the files are read again', () => {
    const cases = [{}, { settingsStatus: SettingsStatus.ReadingAgain() }].map((over) => {
      renderBar(ready, over)
      const shown = {
        sentence: screen.getByRole('status').textContent,
        writeDisabled: writeButton(ready).disabled,
      }
      cleanup()
      return shown
    })

    expect(cases).toEqual([
      { sentence: readySentence(ready.totals.overall), writeDisabled: false },
      { sentence: READING_AGAIN_MESSAGE, writeDisabled: true },
    ])
  })

  it('shows Import busy while the write is in flight, still described by the sentence', () => {
    renderBar(ready, { writeInFlight: true })

    const sentence = screen.getByRole('status')
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: IMPORTING_LABEL })
    expect({
      sentence: sentence.textContent,
      disabled: busy.disabled,
      busy: busy.getAttribute('aria-busy'),
      describedBySentence: busy.getAttribute('aria-describedby') === sentence.id,
    }).toEqual({
      sentence: readySentence(ready.totals.overall),
      disabled: true,
      busy: 'true',
      describedBySentence: true,
    })
  })

  it('says no records were read when there is nothing to import, with no Import', () => {
    renderBar(reviewedPlanOf(planOfEntries([])))

    expect([screen.getByRole('status').textContent, screen.queryByRole('button')]).toEqual([
      NO_RECORDS_READ_SENTENCE,
      null,
    ])
  })
})

describe('the lines above the write bar', () => {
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
