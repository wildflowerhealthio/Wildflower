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
import { describe, expect, it } from 'vite-plus/test'

import { formatRegistry } from '../../registry.ts'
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
  NO_RECORDS_READ_SENTENCE,
  READING_AGAIN_MESSAGE,
  readySentence,
  settingsNotAppliedMessage,
  undecidedRecordLine,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import * as ImportBarContent from './import-bar-content.ts'

/**
 * Covers what the import bar reads: the line naming the first record with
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

/** The bar over `review`, nothing failed, the settings applied, the write not in flight, every choice kept, but for `over`. */
const contentOf = (
  review: Review,
  over: Partial<Omit<Parameters<typeof ImportBarContent.of>[0], 'review'>> = {}
): ImportBarContent.Type =>
  ImportBarContent.of({
    review,
    writeFailure: Option.none(),
    importInFlight: false,
    settingsStatus: SettingsStatus.Applied(),
    choicesNotKept: 0,
    ...over,
  })

const ready = reviewedPlanOf(planOfEntries([newObservation]))

describe('ImportBarContent.of', () => {
  it('names the first record with no choice while one has none', () => {
    const review = reviewedPlanOf(
      planOfEntries([
        needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
          probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
        ]),
      ])
    )

    expect(contentOf(review).bar).toMatchObject({
      _tag: 'Blocked',
      undecidedLine: Option.some(
        undecidedRecordLine({ resourceType: 'Patient', title: 'Tyra Banks', fileTitle: 'a.har' })
      ),
    })
  })

  it('says what the write does and lets it be sent, and waits while the files are read again or the write is in flight', () => {
    expect({
      ready: contentOf(ready).bar,
      readingAgain: contentOf(ready, { settingsStatus: SettingsStatus.ReadingAgain() }).bar,
      inFlight: contentOf(ready, { importInFlight: true }).bar,
    }).toMatchObject({
      ready: {
        _tag: 'Ready',
        sentence: readySentence(ready.totals.overall),
        isImportDisabled: false,
      },
      readingAgain: { _tag: 'Ready', sentence: READING_AGAIN_MESSAGE, isImportDisabled: true },
      inFlight: { _tag: 'Ready', isImportDisabled: true },
    })
  })

  it('says no records were read when there is nothing to import', () => {
    expect(contentOf(reviewedPlanOf(planOfEntries([]))).bar).toEqual({
      _tag: 'NothingToImport',
      sentence: NO_RECORDS_READ_SENTENCE,
    })
  })

  it('says above the bar why the write failed, the settings not applied and the choices not kept, only when there are', () => {
    const failure = WriteFailure.Unanswered()
    const notApplied = SettingsStatus.NotApplied({
      formats: ['har'],
      readAgainFailure: Option.some(ReadAgainFailure.ReadingFilesFailed()),
    })
    const { writeFailure, settingsNotApplied, choicesNotKept } = contentOf(ready, {
      writeFailure: Option.some(failure),
      settingsStatus: notApplied,
      choicesNotKept: 2,
    })
    const none = contentOf(ready)

    expect({
      writeFailure,
      settingsNotApplied,
      choicesNotKept,
      none: [none.writeFailure, none.settingsNotApplied, none.choicesNotKept],
    }).toEqual({
      writeFailure: Option.some({ message: writeFailureMessage(failure), refusals: Option.none() }),
      settingsNotApplied: Option.some(
        settingsNotAppliedMessage(
          [formatRegistry.har.display.title],
          Option.some(ReadAgainFailure.ReadingFilesFailed())
        )
      ),
      choicesNotKept: Option.some(choicesNotKeptLine(2)),
      none: [Option.none(), Option.none(), Option.none()],
    })
  })
})
