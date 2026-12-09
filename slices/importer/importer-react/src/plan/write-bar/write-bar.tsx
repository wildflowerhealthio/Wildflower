import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import { Match, Option } from 'effect'
import { type JSX, useId } from 'react'

import { writeButtonLabel } from '../wording/plan-text.ts'
import { NothingToWriteSentence } from './nothing-to-write-sentence.tsx'
import { ReadyToWriteSentence } from './ready-to-write-sentence.tsx'
import { UndecidedRecordLine } from './undecided-record-line.tsx'
import { WriteButton } from './write-button.tsx'
import styles from './write-bar.module.css'

/** What {@link WriteBar} shows and does. */
interface WriteBarProps {
  readonly review: Review
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings: while it is read again Import waits. */
  readonly settingsStatus: SettingsStatus
}

/** What the bar shows for the review's write: its sentence, and Import when the write has something to do. */
interface WriteBarParts {
  readonly sentence: JSX.Element
  /** Import, and whether it waits on something other than its write; `None` when there is nothing to write. */
  readonly importWaits: Option.Option<boolean>
}

/**
 * The write bar, by the review's write: while a record has no choice, the
 * line naming the first such record (`UndecidedRecordLine`) and Import
 * waiting; when nothing would be written, a sentence saying so
 * (`NothingToWriteSentence`) and no Import; else what the write does
 * (`ReadyToWriteSentence`) and Import, waiting while the files are read
 * again. Import is described by the sentence before it, whose id the bar
 * makes, and sits in its own card, which sticks below 768px.
 */
const WriteBar = ({ review, writeInFlight, settingsStatus }: WriteBarProps): JSX.Element => {
  const sentenceId = useId()
  const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
  const { sentence, importWaits } = Match.value(review.write).pipe(
    Match.tag('Blocked', ({ undecided }): WriteBarParts => ({
      sentence: (
        <UndecidedRecordLine
          plan={review.plan}
          readAt={review.readAt}
          undecidedKey={undecided[0]}
          sentenceId={sentenceId}
        />
      ),
      importWaits: Option.some(true),
    })),
    Match.tag('Ready', (ready): WriteBarParts =>
      ImportWrite.isNothingToWrite(ready)
        ? {
            sentence: <NothingToWriteSentence overall={review.totals.overall} />,
            importWaits: Option.none(),
          }
        : {
            sentence: (
              <ReadyToWriteSentence
                overall={review.totals.overall}
                isReadingAgain={isReadingAgain}
                sentenceId={sentenceId}
              />
            ),
            importWaits: Option.some(isReadingAgain),
          }
    ),
    Match.exhaustive
  )
  return (
    <div className={styles['write-bar']}>
      {sentence}
      {importWaits.pipe(
        Option.map((waits) => (
          <div key="import" className={styles['write-bar__import']}>
            <WriteButton
              label={writeButtonLabel(review.totals.overall)}
              disabled={waits}
              writeInFlight={writeInFlight}
              sentenceId={sentenceId}
            />
          </div>
        )),
        Option.getOrNull
      )}
    </div>
  )
}

export { WriteBar }
export type { WriteBarProps }
