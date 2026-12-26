import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { LoadingLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { Match, Option } from 'effect'
import { Fragment, type JSX, useMemo } from 'react'

import type { TrainingRecord } from '@wildflowerhealthio/strength-record'
import { trainingRecordQueryOf } from '../../../record/record-queries.ts'
import { TrainingRecordNotices } from '../../../record/training-record-notices.tsx'
import { useStrengthContext } from '../../../router-context.ts'
import type { StrengthSession } from '../../../session/strength-session.ts'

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
 * which stay over the record last read: what the lifter has entered there, an
 * edit or a save to try again, is not lost with it.
 */
const LifterTab = ({ children }: LifterTabProps): JSX.Element => {
  const lifterRecordRead = useLifterRecord()
  const tabOver = (lifterRecord: LifterRecord): JSX.Element => (
    <>
      <TrainingRecordNotices trainingRecord={lifterRecord.trainingRecord} />
      {children(lifterRecord)}
    </>
  )
  // The tab has one place in both cases that show it, so it is never remounted between them.
  return Match.value(lifterRecordRead).pipe(
    Match.when({ kind: 'failed' }, ({ error, lastRead }) => (
      <>
        <ReadFailureLine subject="your training" error={error} />
        {lastRead.pipe(
          Option.map((lastLifterRecord) => (
            <Fragment key="tab">{tabOver(lastLifterRecord)}</Fragment>
          )),
          Option.getOrNull
        )}
      </>
    )),
    Match.when({ kind: 'loading' }, () => <LoadingLine subject="your training" />),
    Match.when({ kind: 'read' }, (read) => (
      <>
        {null}
        <Fragment key="tab">{tabOver(read)}</Fragment>
      </>
    )),
    Match.exhaustive
  )
}

export { LifterTab, type LifterRecord, type LifterRecordRead, type LifterTabProps, useLifterRecord }
