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
import { NOT_RECOGNISED_LINE, UNREADABLE_LINE } from '../wording/plan-text.ts'
import * as SummaryFiles from './summary-files.ts'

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

describe('SummaryFiles', () => {
  it('lists the file set, then the files nothing was read from, and counts every picked file', () => {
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

    const fileLines = SummaryFiles.fileLinesFromBatch(review.totals, batchCopies)

    expect({
      pickedFileCount: SummaryFiles.pickedFileCountOf(review.totals, batchCopies),
      fileLines: fileLines.map(({ title, line, failed }) => ({ title, failed, line })),
    }).toEqual({
      pickedFileCount: 3,
      fileLines: [
        { title: 'a.har', failed: false, line: fileLines[0]?.line },
        { title: 'broken.har', failed: true, line: UNREADABLE_LINE },
        { title: 'notes.txt', failed: true, line: NOT_RECOGNISED_LINE },
      ],
    })
  })
})
