import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import { Match } from 'effect'
import type { JSX } from 'react'

import { NothingToWriteSentence } from './nothing-to-write-sentence.tsx'
import { ReadyToWriteAction } from './ready-to-write-action.tsx'
import { UndecidedRecordAction } from './undecided-record-action.tsx'
import styles from './write-bar.module.css'

/** What {@link WriteBar} shows and does. */
interface WriteBarProps {
  readonly review: Review
  /** Whether the write is in flight. */
  readonly writeInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings: while it is read again Import waits. */
  readonly settingsStatus: SettingsStatus
}

/**
 * The write bar, by the review's write: while a record has no choice, the
 * first such record and a disabled Import (`UndecidedRecordAction`); when
 * nothing would be written, a sentence saying so (`NothingToWriteSentence`);
 * else what the write does and Import (`ReadyToWriteAction`).
 */
const WriteBar = ({ review, writeInFlight, settingsStatus }: WriteBarProps): JSX.Element => (
  <div className={styles['write-bar']}>
    {Match.value(review.write).pipe(
      Match.tag('Blocked', ({ undecided }) => (
        <UndecidedRecordAction
          plan={review.plan}
          readAt={review.readAt}
          undecidedKey={undecided[0]}
          overall={review.totals.overall}
        />
      )),
      Match.tag('Ready', (ready) =>
        ImportWrite.isNothingToWrite(ready) ? (
          <NothingToWriteSentence overall={review.totals.overall} />
        ) : (
          <ReadyToWriteAction
            overall={review.totals.overall}
            isReadingAgain={settingsStatus._tag === 'ReadingAgain'}
            writeInFlight={writeInFlight}
          />
        )
      ),
      Match.exhaustive
    )}
  </div>
)

export { WriteBar }
export type { WriteBarProps }
