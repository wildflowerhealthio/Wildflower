import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { type JSX, useId } from 'react'

import { writeButtonLabel, READING_AGAIN_MESSAGE, readySentence } from '../wording/plan-text.ts'
import { WriteButton } from './write-button.tsx'
import styles from './ready-to-write-action.module.css'

/** What {@link ReadyToWriteAction} shows and does. */
interface ReadyToWriteActionProps {
  /** The plan's counts, which the sentence and Import say. */
  readonly overall: PlanTotals.Counts
  /** Whether the files are read again under changed settings: Import waits. */
  readonly isReadingAgain: boolean
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
}

/**
 * The write bar while the plan can be written: the sentence saying what
 * the write does, or that the files are read again, and Import, which waits
 * while the files are read again and is busy while the write is in flight.
 * Below 768px only the part holding Import sticks.
 */
const ReadyToWriteAction = ({
  overall,
  isReadingAgain,
  writeInFlight,
}: ReadyToWriteActionProps): JSX.Element => {
  const sentenceId = useId()
  return (
    <>
      <p id={sentenceId} role="status" className={styles['ready-to-write-action__sentence']}>
        {isReadingAgain ? READING_AGAIN_MESSAGE : readySentence(overall)}
      </p>
      <WriteButton
        label={writeButtonLabel(overall)}
        disabled={isReadingAgain}
        writeInFlight={writeInFlight}
        sentenceId={sentenceId}
      />
    </>
  )
}

export { ReadyToWriteAction }
export type { ReadyToWriteActionProps }
