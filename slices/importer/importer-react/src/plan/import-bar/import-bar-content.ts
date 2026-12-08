/**
 * Import bar content: what the import bar and the lines above it say, read
 * off the review, the last write's failure and the settings' status.
 *
 * @packageDocumentation
 */
import {
  ImportPlan,
  IncomingRecord,
  type RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, PlanTotals, type Review } from '@wildflowerhealthio/importer-core/review'
import type { WriteFailure } from '@wildflowerhealthio/importer-core/writing'
import { Data, type DateTime, Match, Option } from 'effect'

import { formatRegistry } from '../../registry.ts'
import {
  choicesNotKeptLine,
  importButtonLabel,
  NO_RECORDS_READ_SENTENCE,
  NOTHING_TO_IMPORT_SENTENCE,
  READING_AGAIN_MESSAGE,
  readySentence,
  refusalMessagesOf,
  settingsNotAppliedMessage,
  undecidedRecordLine,
  writeFailureMessage,
} from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'

/** Why the last write did not end in an import: its message, and each distinct refusal when the server refused it. */
interface WriteFailureNotice {
  readonly message: string
  /** `None` when the server did not answer. */
  readonly refusals: Option.Option<readonly string[]>
}

/**
 * The bar itself: while a record has no choice, the line naming it, the
 * key of its record, which Go to record scrolls to, and the disabled Import
 * button's label (`Blocked`); when nothing would be written, the sentence
 * saying so (`NothingToImport`); else the sentence saying what the write
 * does and the Import button (`Ready`).
 */
type Bar = Data.TaggedEnum<{
  Blocked: {
    /** "Select a Patient record for Tyra Banks from a.har."; `None` when the plan does not hold the record. */
    readonly undecidedLine: Option.Option<string>
    readonly recordKey: RecordKey.Type
    readonly importLabel: string
  }
  NothingToImport: { readonly sentence: string }
  Ready: {
    readonly sentence: string
    readonly importLabel: string
    /** While the write is in flight, or the files are read again. */
    readonly isImportDisabled: boolean
  }
}>

const Bar = Data.taggedEnum<Bar>()

/** Every part of the import bar, and of the lines above it. */
interface Type {
  /** `None` unless the last write did not end in an import. */
  readonly writeFailure: Option.Option<WriteFailureNotice>
  /** That settings were not applied, by format, and why the last read again failed; `None` unless they were not. */
  readonly settingsNotApplied: Option.Option<string>
  /** How many choices the last read again could not keep; `None` when it kept every one. */
  readonly choicesNotKept: Option.Option<string>
  readonly bar: Bar
}

/** What {@link of} reads the import bar off. */
interface ImportBarState {
  readonly review: Review
  /** Why the last write did not end in an import, when one was sent. */
  readonly writeFailure: Option.Option<WriteFailure.Type>
  /** Whether the write is in flight. */
  readonly importInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings. */
  readonly settingsStatus: SettingsStatus
  /** How many of the reviewer's choices the last read again could not keep. */
  readonly choicesNotKept: number
}

/** The line naming the record under `key`, the first that has no choice. */
const undecidedLineOf = (
  plan: ImportPlan.Type,
  readAt: DateTime.DateTime,
  key: RecordKey.Type
): Option.Option<string> =>
  Option.map(ImportPlan.get(plan, key), ({ record }) =>
    undecidedRecordLine({
      resourceType: IncomingRecord.resourceTypeOf(record),
      title: RecordText.titleOf(readAt, record),
      fileTitle: RecordText.fileTitleOf(record),
    })
  )

/** What the notice says of `failure`. */
const writeFailureNoticeOf = (failure: WriteFailure.Type): WriteFailureNotice => ({
  message: writeFailureMessage(failure),
  refusals: Match.value(failure).pipe(
    Match.tag('Refused', ({ outcomes }) => Option.some(refusalMessagesOf(outcomes))),
    Match.tag('Unanswered', () => Option.none()),
    Match.exhaustive
  ),
})

/** What the bar and the lines above it say. */
const of = ({
  review,
  writeFailure,
  importInFlight,
  settingsStatus,
  choicesNotKept,
}: ImportBarState): Type => {
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  const { overall } = review.totals
  const importLabel = importButtonLabel(overall)
  return {
    writeFailure: Option.map(writeFailure, writeFailureNoticeOf),
    settingsNotApplied: Match.value(settingsStatus).pipe(
      Match.tag('NotApplied', ({ formats, readAgainFailure }) =>
        Option.some(
          settingsNotAppliedMessage(
            formats.map((format) => formatRegistry[format].display.title),
            readAgainFailure
          )
        )
      ),
      Match.orElse(() => Option.none())
    ),
    choicesNotKept: Option.liftPredicate(
      choicesNotKeptLine(choicesNotKept),
      () => choicesNotKept > 0
    ),
    bar: Match.value(review.write).pipe(
      Match.tag('Blocked', ({ undecided }) =>
        Bar.Blocked({
          undecidedLine: undecidedLineOf(review.plan, review.readAt, undecided[0]),
          recordKey: undecided[0],
          importLabel,
        })
      ),
      Match.tag('Ready', (ready) =>
        ImportWrite.isNothingToImport(ready)
          ? Bar.NothingToImport({
              sentence:
                PlanTotals.recordsOf(overall) === 0
                  ? NO_RECORDS_READ_SENTENCE
                  : NOTHING_TO_IMPORT_SENTENCE,
            })
          : Bar.Ready({
              sentence: isReadingAgain ? READING_AGAIN_MESSAGE : readySentence(overall),
              importLabel,
              isImportDisabled: importInFlight || isReadingAgain,
            })
      ),
      Match.exhaustive
    ),
  }
}

export { of }
export type { Type, WriteFailureNotice }
