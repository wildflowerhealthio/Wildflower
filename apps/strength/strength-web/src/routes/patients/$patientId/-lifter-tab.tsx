import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { LoadingLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'
import { type JSX, useMemo } from 'react'

import type { TrainingRecord } from '@wildflowerhealthio/strength-record'
import { trainingRecordQueryOf } from '../../../record/record-queries.ts'
import { TrainingRecordNotices } from '../../../record/training-record-notices.tsx'
import { useStrengthContext } from '../../../router-context.ts'
import type { StrengthSession } from '../../../session/strength-session.ts'
import styles from './-lifter-tab.module.css'

/** What a lifter's tab is drawn over: what it writes through, and what it shows. */
interface LifterRecord {
  /** The lifter's session, which every write takes. */
  readonly session: StrengthSession
  /** The lifter's training record, as read off the server. */
  readonly trainingRecord: TrainingRecord
}

/** Where the read a {@link LifterTab} waits on stands. */
type LifterRecordRead =
  | {
      readonly kind: 'failed'
      readonly error: unknown
      /** What an earlier read found, when it is a refetch that failed. */
      readonly lastRead: Option.Option<LifterRecord>
      /** Reads the record again. */
      readonly readAgain: () => void
      /** Whether it is being read again now. */
      readonly isReading: boolean
    }
  | { readonly kind: 'loading' }
  | ({ readonly kind: 'read' } & LifterRecord)

/**
 * The training record (`readTrainingRecord`) of the lifter the path names,
 * with the {@link StrengthSession} their writes go through.
 */
const useLifterRecord = (): LifterRecordRead => {
  const { runAuthed } = useStrengthContext()
  const patientId = useParams({
    from: '/patients/$patientId',
    select: (params) => params.patientId,
  })
  const session = useMemo((): StrengthSession => ({ patientId, runAuthed }), [patientId, runAuthed])
  const trainingRecord = useQuery(trainingRecordQueryOf(runAuthed, patientId))

  if (trainingRecord.isError) {
    return {
      kind: 'failed',
      error: trainingRecord.error,
      lastRead: Option.map(Option.fromNullable(trainingRecord.data), (lastTrainingRecord) => ({
        session,
        trainingRecord: lastTrainingRecord,
      })),
      readAgain: () => {
        void trainingRecord.refetch()
      },
      isReading: trainingRecord.isFetching,
    }
  }
  if (trainingRecord.data === undefined) return { kind: 'loading' }
  return { kind: 'read', session, trainingRecord: trainingRecord.data }
}

/** Props for {@link LifterTab}. */
interface LifterTabProps {
  /** The tab's body, over the lifter's record once it is read. */
  readonly children: (lifterRecord: LifterRecord) => JSX.Element
}

/**
 * A tab that writes (Today, Plan): the lifter's training record, what of it
 * could not be read, and `children` over it, writing through the lifter's
 * {@link StrengthSession}.
 *
 * @remarks
 * A later read that fails, as when the server stops, is said above `children`,
 * which stay over the record last read, so an edit or a save to try again is
 * not lost with it. They are disabled until the record is read: it may no
 * longer be as shown, since a write can land and only the read after it fail,
 * and writing from it then would write a workout twice, or against a request
 * already closed.
 */
const LifterTab = ({ children }: LifterTabProps): JSX.Element => {
  const lifterRecordRead = useLifterRecord()
  if (lifterRecordRead.kind === 'loading') return <LoadingLine subject="your training" />
  const shownRecord =
    lifterRecordRead.kind === 'read' ? Option.some(lifterRecordRead) : lifterRecordRead.lastRead
  // One tree for both cases, so `children` are never remounted between them.
  return (
    <>
      {lifterRecordRead.kind === 'failed' ? (
        <div key="failure">
          <ReadFailureLine subject="your training" error={lifterRecordRead.error} />
          <button
            type="button"
            className="button-2 outline"
            disabled={lifterRecordRead.isReading}
            onClick={lifterRecordRead.readAgain}
          >
            {lifterRecordRead.isReading ? 'Reading…' : 'Try again'}
          </button>
        </div>
      ) : null}
      {shownRecord.pipe(
        Option.map((lifterRecord) => (
          <fieldset
            key="tab"
            className={styles['lifter-tab__record']}
            disabled={lifterRecordRead.kind === 'failed'}
          >
            <TrainingRecordNotices trainingRecord={lifterRecord.trainingRecord} />
            {children(lifterRecord)}
          </fieldset>
        )),
        Option.getOrNull
      )}
    </>
  )
}

export { LifterTab, type LifterRecord, type LifterRecordRead, type LifterTabProps, useLifterRecord }
