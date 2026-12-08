import {
  MatchedRecord,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { FormatDecode, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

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
  NOT_RECOGNISED_LINE,
  openLine,
  summaryTitle,
  UNREADABLE_LINE,
} from '../wording/plan-text.ts'
import * as SummaryCardContent from './summary-card-content.ts'

/**
 * Covers what the summary card reads: its title over the files picked, its
 * counts, the open line only while a record has no choice, and a line per
 * file set then per file nothing was read from.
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

/** A picked file named `fileName`. */
const pickedFile = (fileName: string): PickedFile.Type => ({
  id: `0:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
})

/** `file` as a HAR file that could not be read. */
const unreadableHar = (file: PickedFile.Type): FormatDecode.UnreadableFile =>
  FormatDecode.makeUnreadableFile(
    'har',
    file,
    new ParseResult.ParseError({
      issue: new ParseResult.Type(Schema.Unknown.ast, file.fileName, 'rejected'),
    })
  )

describe('SummaryCardContent.of', () => {
  it('counts a record with no choice as open, and lists the file set and the files nothing was read from', () => {
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const review = reviewedPlanOf(planOfEntries([newObservation, tyra]))
    const batchCopies = {
      ...review.batchCopies,
      formats: review.batchCopies.formats.map((format, index) =>
        index === 0
          ? { ...format, unreadableFiles: [unreadableHar(pickedFile('broken.har'))] }
          : format
      ),
      unrecognizedFiles: [{ id: 'n', title: 'notes.txt', files: [pickedFile('notes.txt')] }],
    }

    const content = SummaryCardContent.of(review.totals, batchCopies)

    expect({
      title: content.title,
      counts: [content.create, content.update, content.linkToExisting, content.needsDecision],
      open: content.open,
      files: content.files.map(({ title, line, failed }) => ({ title, failed, line })),
    }).toEqual({
      title: summaryTitle(2, 3),
      counts: [1, 0, 0, 1],
      open: Option.some(openLine(1)),
      files: [
        { title: 'a.har', failed: false, line: content.files[0]?.line },
        { title: 'broken.har', failed: true, line: UNREADABLE_LINE },
        { title: 'notes.txt', failed: true, line: NOT_RECOGNISED_LINE },
      ],
    })
  })

  it('says nothing open once every record has a choice', () => {
    const review = reviewedPlanOf(planOfEntries([newObservation]))

    expect(SummaryCardContent.of(review.totals, review.batchCopies).open).toEqual(Option.none())
  })
})
