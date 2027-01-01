import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, Option, pipe } from 'effect'
import { useState } from 'react'

import { TRAINING_RECORD_KEY } from './training-record.ts'
import {
  checkWaitingWorkouts,
  inTurn,
  isOnRecord,
  saveSubmission,
  type WaitingWorkoutWrite,
  type WorkoutWrite,
} from './write-waiting-workouts.ts'

/** The writes of the waiting workouts, as the page holds them. */
interface WaitingWorkoutWrites {
  /**
   * Where each waiting workout stands, once its lifter's have been checked
   * and taken in turn ({@link inTurn}): those an earlier visit wrote last, and
   * the others in the order performed. A save or a removal moves none of them.
   */
  readonly writes: ReadonlyArray<WaitingWorkoutWrite>
  /** Whether a lifter's workouts are being checked for the first time. */
  readonly isChecking: boolean
  /** What broke while checking or saving, in place of an outcome; `null` when every one gave one. */
  readonly error: Error | null
  /** Check again the workouts whose check failed. */
  readonly retry: () => void
  /** Whether {@link WaitingWorkoutWrites.retry}'s checks are under way. */
  readonly isRetrying: boolean
  /** Whether the workout `id` names is being saved now. */
  readonly isSaving: (id: FinishedWorkout.Id) => boolean
  /** Whether any workout is being saved now, so the page must not be left. */
  readonly isSavingAny: boolean
  /** Save a waiting workout as its lifter has checked it, as `submission`. */
  readonly save: (
    waiting: FinishedWorkout.Waiting,
    submission: WorkoutSubmission.Type
  ) => Promise<void>
}

/** Whose record a waiting workout goes on; workouts typed into the table, on nobody's, share one key. */
const recordKeyOf = (waiting: FinishedWorkout.Waiting): string =>
  pipe(
    WorkoutSubmission.fromWaiting(waiting),
    Option.match({ onNone: () => 'typed', onSome: ({ patientId }) => `Patient/${patientId}` })
  )

/** The key of the checks of every waiting workout whose record is `recordKey`. */
const checksKeyOf = (recordKey: string) =>
  ['watch-lifts', 'waiting-workout-checks', recordKey] as const

/** A save's outcome, kept for the open page. */
interface Saved {
  readonly id: FinishedWorkout.Id
  readonly workoutWrite: WorkoutWrite
}

/**
 * Checks the `waiting` workouts against the lifters' records as the page
 * opens, writing nothing, the lifters side by side and each lifter's own one
 * after another ({@link checkWaitingWorkouts}); and saves each at its lifter's
 * press ({@link saveSubmission}). Those `removed` from the phone hold no later
 * one back: each is checked on its own, so a removal, or keeping one after
 * all, reads nothing again.
 *
 * @remarks
 * The checks are held as queries: the page's opening starts them, and a query
 * runs once however often its component mounts. Each is never stale and never
 * retried by itself. A save is held beside them for as long as the page is
 * open, and checks its lifter's workouts again once it has an outcome, since
 * the next one waits for it: saved, refused, or failed, which may yet have
 * reached the record. A failed save gives way to a check since that finds the
 * workout on the record.
 */
const useWaitingWorkoutWrites = (
  waiting: ReadonlyArray<FinishedWorkout.Waiting>,
  removed: ReadonlyArray<FinishedWorkout.Id>
): WaitingWorkoutWrites => {
  const runSmart = useRunSmart()
  const queryClient = useQueryClient()
  const checks = useQueries({
    queries: Object.entries(Arr.groupBy(waiting, recordKeyOf)).map(
      ([recordKey, waitingOfLifter]) => ({
        queryKey: [
          ...checksKeyOf(recordKey),
          waitingOfLifter.map(({ finishedWorkout }) => finishedWorkout.sessionId),
        ],
        queryFn: () => runSmart(checkWaitingWorkouts(waitingOfLifter)),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        retry: false,
      })
    ),
  })
  const [saves, setSaves] = useState<ReadonlyArray<Saved>>([])
  const [saving, setSaving] = useState<ReadonlyArray<FinishedWorkout.Id>>([])
  const [saveError, setSaveError] = useState<Error | null>(null)
  const [isRetrying, setIsRetrying] = useState(false)

  const isSaving = (id: FinishedWorkout.Id): boolean =>
    saving.some((savingId) => FinishedWorkout.hasId(savingId, id))

  const savedOf = (id: FinishedWorkout.Id): Option.Option<WorkoutWrite> =>
    pipe(
      Arr.findLast(saves, (saved) => FinishedWorkout.hasId(saved.id, id)),
      Option.map(({ workoutWrite }) => workoutWrite)
    )

  const save = (
    waitingWorkout: FinishedWorkout.Waiting,
    submission: WorkoutSubmission.Type
  ): Promise<void> => {
    const id = FinishedWorkout.idOf(waitingWorkout.finishedWorkout)
    // One save at a time per workout: its button is disabled while one runs.
    if (isSaving(id)) return Promise.resolve()
    setSaving((before) => [...before, id])
    setSaveError(null)
    return runSmart(saveSubmission(submission))
      .then(async (workoutWrite) => {
        setSaves((before) => [...before, { id, workoutWrite }])
        // The records read since may be from before this write, or one that
        // failed and may yet have reached the server.
        queryClient.removeQueries({ queryKey: TRAINING_RECORD_KEY })
        await queryClient.refetchQueries({ queryKey: checksKeyOf(recordKeyOf(waitingWorkout)) })
      })
      .catch((error: unknown) => {
        setSaveError(error instanceof Error ? error : new Error(String(error)))
      })
      .finally(() => {
        setSaving((before) => before.filter((savingId) => !FinishedWorkout.hasId(savingId, id)))
      })
  }

  const retry = (): void => {
    // One retry at a time: a second would cancel the first's checks and start them over.
    if (isRetrying) return
    setIsRetrying(true)
    // The records read since are from before these checks.
    queryClient.removeQueries({ queryKey: TRAINING_RECORD_KEY })
    void Promise.all(
      checks
        .filter(({ data }) => data?.some(({ workoutWrite }) => workoutWrite._tag === 'Failed'))
        .map(({ refetch }) => refetch())
    ).finally(() => {
      setIsRetrying(false)
    })
  }

  const isRemoved = (id: FinishedWorkout.Id): boolean =>
    removed.some((removedId) => FinishedWorkout.hasId(removedId, id))
  const withSaved = (checkedWrite: WaitingWorkoutWrite): WaitingWorkoutWrite =>
    pipe(
      savedOf(FinishedWorkout.idOf(checkedWrite.waiting.finishedWorkout)),
      Option.filter(
        (saved) => !(saved._tag === 'Unsaved' && isOnRecord(checkedWrite.workoutWrite))
      ),
      Option.map((workoutWrite) => ({ waiting: checkedWrite.waiting, workoutWrite })),
      Option.getOrElse(() => checkedWrite)
    )
  const writesInTurn = checks.flatMap(({ data }) =>
    inTurn((data ?? []).map(withSaved), { isRemoved, isSaving })
  )
  const isWrittenEarlier = ({
    waiting: { finishedWorkout },
    workoutWrite,
  }: WaitingWorkoutWrite): boolean =>
    isOnRecord(workoutWrite) && Option.isNone(savedOf(FinishedWorkout.idOf(finishedWorkout)))
  const [toWrite, writtenEarlier] = Arr.partition(writesInTurn, isWrittenEarlier)
  return {
    writes: [...toWrite, ...writtenEarlier],
    isChecking: checks.some(({ isPending }) => isPending),
    error: checks.find(({ error }) => error !== null)?.error ?? saveError,
    retry,
    isRetrying,
    isSaving,
    isSavingAny: saving.length > 0,
    save,
  }
}

export { useWaitingWorkoutWrites, type WaitingWorkoutWrites }
