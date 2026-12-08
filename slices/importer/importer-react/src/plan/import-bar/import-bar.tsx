import type { SettingsStatus } from '@wildflowerhealthio/importer-core/import-machine'
import { ImportWrite, type Review } from '@wildflowerhealthio/importer-core/review'
import { Match } from 'effect'
import type { JSX } from 'react'

import { NothingToImportSentence } from './nothing-to-import-sentence.tsx'
import { ReadyToImportAction } from './ready-to-import-action.tsx'
import { UndecidedRecordAction } from './undecided-record-action.tsx'
import styles from './import-bar.module.css'

/** What {@link ImportBar} shows and does. */
interface ImportBarProps {
  readonly review: Review
  /** Whether the write is in flight. */
  readonly importInFlight: boolean
  /** Whether the plan shown was read under the reviewer's settings: while it is read again Import waits. */
  readonly settingsStatus: SettingsStatus
}

/**
 * The import bar, by the review's write: while a record has no choice, the
 * first such record and a disabled Import (`UndecidedRecordAction`); when
 * nothing would be written, a sentence saying so (`NothingToImportSentence`);
 * else what the write does and Import (`ReadyToImportAction`).
 */
const ImportBar = ({ review, importInFlight, settingsStatus }: ImportBarProps): JSX.Element => (
  <div className={styles['import-bar']}>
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
        ImportWrite.isNothingToImport(ready) ? (
          <NothingToImportSentence overall={review.totals.overall} />
        ) : (
          <ReadyToImportAction
            overall={review.totals.overall}
            isReadingAgain={settingsStatus._tag === 'ReadingAgain'}
            importInFlight={importInFlight}
          />
        )
      ),
      Match.exhaustive
    )}
  </div>
)

export { ImportBar }
export type { ImportBarProps }
