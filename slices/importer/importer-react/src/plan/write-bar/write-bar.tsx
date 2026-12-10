import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import { Match } from 'effect'
import { type JSX, useId } from 'react'

import { writeButtonLabel } from '../wording/plan-text.ts'
import { NothingToWriteSentence } from './nothing-to-write-sentence.tsx'
import { ReadyToWriteSentence } from './ready-to-write-sentence.tsx'
import { UndecidedRecordLine } from './undecided-record-line.tsx'
import { WriteButton, type WriteReadiness } from './write-button.tsx'
import styles from './write-bar.module.css'

/** What {@link WriteBar} shows and does. */
interface WriteBarProps {
  readonly review: Review
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings: while it is read again Import waits. */
  readonly settingsStatus: SettingsStatus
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
  /** Import in its card, pressable only when `readiness` is `Ready`. */
  const importButton = (readiness: WriteReadiness): JSX.Element => (
    <div className={styles['write-bar__import']}>
      <WriteButton
        label={writeButtonLabel(review.totals.overall)}
        readiness={readiness}
        writeInFlight={writeInFlight}
        sentenceId={sentenceId}
      />
    </div>
  )
  return (
    <div className={styles['write-bar']}>
      {Match.value(review.write).pipe(
        Match.tag('Blocked', ({ undecided }) => (
          <>
            <UndecidedRecordLine
              plan={review.plan}
              readAt={review.readAt}
              undecidedKey={undecided[0]}
              sentenceId={sentenceId}
            />
            {importButton('Blocked')}
          </>
        )),
        Match.tag('Ready', (ready) =>
          ImportWrite.isNothingToWrite(ready) ? (
            <NothingToWriteSentence overall={review.totals.overall} />
          ) : (
            <>
              <ReadyToWriteSentence
                overall={review.totals.overall}
                isReadingAgain={isReadingAgain}
                sentenceId={sentenceId}
              />
              {importButton(isReadingAgain ? 'ReadingAgain' : 'Ready')}
            </>
          )
        ),
        Match.exhaustive
      )}
    </div>
  )
}

export { WriteBar }
export type { WriteBarProps }
