import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import { useIsStuck } from '@wildflowerhealthio/react-kitchen-sink'
import { Match } from 'effect'
import { type JSX, useId, useState } from 'react'

import { writeButtonLabel } from '../wording/plan-text.ts'
import { GoToRecordButton } from './go-to-record-button.tsx'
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

/**
 * The write bar, by the review's write: while a record has no choice, the
 * sentence naming the first such record (`UndecidedRecordLine`), then Go to
 * record and Import waiting; when nothing would be written, a sentence saying
 * so (`NothingToWriteSentence`) and no Import; else what the write does
 * (`ReadyToWriteSentence`) and Import, waiting while the files are read
 * again. Import is described by the sentence before it, whose id the bar
 * makes, and sits in its own card, the count needing a decision beside it,
 * which sticks below 768px; from 768px the whole bar sticks. While whichever
 * sticks is stuck, the bar says so (`write-bar--stuck`) and runs to the
 * window's edges.
 */
const WriteBar = ({ review, writeInFlight, settingsStatus }: WriteBarProps): JSX.Element => {
  const sentenceId = useId()
  const [bar, setBar] = useState<HTMLDivElement | null>(null)
  const [importCard, setImportCard] = useState<HTMLDivElement | null>(null)
  const isBarStuck = useIsStuck(bar)
  const isImportCardStuck = useIsStuck(importCard)
  return (
    <div
      ref={setBar}
      className={
        isBarStuck || isImportCardStuck
          ? `${styles['write-bar']} ${styles['write-bar--stuck']}`
          : styles['write-bar']
      }
    >
      {Match.value(review.write).pipe(
        Match.tag('Blocked', ({ undecided }) => (
          <>
            <UndecidedRecordLine
              plan={review.plan}
              readAt={review.readAt}
              undecidedKey={undecided[0]}
              sentenceId={sentenceId}
            />
            <div ref={setImportCard} className={styles['write-bar__import']}>
              <GoToRecordButton plan={review.plan} undecided={undecided} />
              <WriteButton
                label={writeButtonLabel(review.totals.overall)}
                disabled
                writeInFlight={writeInFlight}
                sentenceId={sentenceId}
              />
            </div>
          </>
        )),
        Match.tag('Ready', (ready) => {
          if (ImportWrite.isNothingToWrite(ready)) {
            return <NothingToWriteSentence overall={review.totals.overall} />
          }
          const isReadingAgain = settingsStatus._tag === 'ReadingAgain'
          return (
            <>
              <ReadyToWriteSentence
                overall={review.totals.overall}
                isReadingAgain={isReadingAgain}
                sentenceId={sentenceId}
              />
              <div ref={setImportCard} className={styles['write-bar__import']}>
                <WriteButton
                  label={writeButtonLabel(review.totals.overall)}
                  disabled={isReadingAgain}
                  writeInFlight={writeInFlight}
                  sentenceId={sentenceId}
                />
              </div>
            </>
          )
        }),
        Match.exhaustive
      )}
    </div>
  )
}

export { WriteBar }
export type { WriteBarProps }
