import {
  FileSet,
  RecordWithCandidates,
  PlanEntry,
  RecordChoice,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import { formatRegistry } from '@wildflowerhealthio/importer-core/formats'
import { FormatDecode, type PickedFile } from '@wildflowerhealthio/importer-fundamentals'
import { HashMap, Option, ParseResult, Schema } from 'effect'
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
  skippedAsSameFileLine,
  UNREADABLE_LINE,
} from '../wording/plan-text.ts'
import * as SummaryFiles from './summary-files.ts'

/**
 * Covers what the summary card reads: its title over the files picked, its
 * counts, the open line only while a record has no choice, and a line per
 * file set then per file nothing was read from.
 */

/** A new Observation, suggested to be saved as new. */
const newObservation = PlanEntry.make(
  RecordWithCandidates.nothingFound(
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

/** Why the test's unreadable files could not be read. */
const rejected = (fileName: string): ParseResult.ParseError =>
  new ParseResult.ParseError({
    issue: new ParseResult.Type(Schema.Unknown.ast, fileName, 'rejected'),
  })

/** `file` as a HAR file that could not be read. */
const unreadableHar = (file: PickedFile.Type): FormatDecode.UnreadableFile =>
  FormatDecode.makeUnreadableFile('har', file, rejected(file.fileName))

/** A DICOM study of two files that could not be read. */
const unreadableStudy = FileSet.unreadable({
  format: 'dicom',
  pickedFiles: [pickedFile('scan-1.dcm'), pickedFile('scan-2.dcm')],
  contentHashes: HashMap.empty(),
  settings: formatRegistry.dicom.defaultSettings,
  error: rejected('scan-1.dcm'),
})

describe('SummaryFiles', () => {
  it('lists the file set, then the files nothing was read from, each file of a file set that could not be read among them, then the files skipped as the same file as an earlier one, each keyed by its format and pick, and counts every picked file', () => {
    const tyra = needingDecision(incomingRecordOf(tyraWire(), 'Tyra'), [
      probableMatch(storedOf({ ...tyraWire(), id: 's-1' })),
    ])
    const review = reviewedPlanOf(planOfEntries([newObservation, tyra]))
    const batch = {
      ...review,
      fileSets: [...review.fileSets, unreadableStudy],
      unreadableFiles: [unreadableHar(pickedFile('broken.har'))],
      unrecognizedFiles: [pickedFile('notes.txt')],
      duplicateFiles: [{ pickedFile: pickedFile('a (1).har'), sameFileAs: pickedFile('a.har') }],
    }

    const fileLines = SummaryFiles.fileLinesFromBatch(review.totals, batch)

    expect({
      pickedFileCount: SummaryFiles.pickedFileCountOf(review.totals, batch),
      fileLines,
    }).toEqual({
      pickedFileCount: 6,
      fileLines: [
        { key: fileLines[0]?.key, title: 'a.har', failed: false, line: fileLines[0]?.line },
        { key: 'har/0:broken.har', title: 'broken.har', failed: true, line: UNREADABLE_LINE },
        { key: 'dicom/0:scan-1.dcm', title: 'scan-1.dcm', failed: true, line: UNREADABLE_LINE },
        { key: 'dicom/0:scan-2.dcm', title: 'scan-2.dcm', failed: true, line: UNREADABLE_LINE },
        {
          key: 'unrecognized/0:notes.txt',
          title: 'notes.txt',
          failed: true,
          line: NOT_RECOGNISED_LINE,
        },
        {
          key: 'duplicate/0:a (1).har',
          title: 'a (1).har',
          failed: false,
          line: skippedAsSameFileLine('a.har'),
        },
      ],
    })
  })
})
