import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { type FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, Option, pipe } from 'effect'

import { TRAINING_RECORD_KEY } from './training-record.ts'
import { type WaitingWorkoutWrite, writeWaitingWorkouts } from './write-waiting-workouts.ts'

/** The writes of the waiting workouts, as the page holds them. */
interface WaitingWorkoutWrites {
  /** What came of each write that has settled. */
  readonly writes: ReadonlyArray<WaitingWorkoutWrite>
  readonly isWriting: boolean
  /** What broke while writing, in place of an outcome; `null` when every write gave one. */
  readonly error: Error | null
  /** Try the failed ones again. */
  readonly retry: () => void
}

/** Whose record a waiting workout goes on; workouts typed into the table, on nobody's, share one key. */
const recordKeyOf = (waiting: FinishedWorkout.Waiting): string =>
  pipe(
    WorkoutSubmission.fromWaiting(waiting),
    Option.match({ onNone: () => 'typed', onSome: ({ patientId }) => `Patient/${patientId}` })
  )

/**
 * Writes the `waiting` workouts to the lifters' records as the page opens,
 * the lifters side by side and each lifter's own in turn
 * ({@link writeWaitingWorkouts}).
 *
 * @remarks
 * Held as queries, not mutations: the page's opening starts them, not a
 * press, and a query runs once however often its component mounts. Each is
 * never stale and never retried by itself, and running one again writes
 * nothing twice, since a workout already on the record is left alone.
 */
const useWaitingWorkoutWrites = (
  waiting: ReadonlyArray<FinishedWorkout.Waiting>
): WaitingWorkoutWrites => {
  const runSmart = useRunSmart()
  const queryClient = useQueryClient()
  const queries = useQueries({
    queries: Object.entries(Arr.groupBy(waiting, recordKeyOf)).map(
      ([recordKey, waitingOfLifter]) => ({
        queryKey: [
          'watch-lifts',
          'waiting-workout-writes',
          recordKey,
          waitingOfLifter.map(({ finishedWorkout }) => finishedWorkout.sessionId),
        ],
        queryFn: () => runSmart(writeWaitingWorkouts(waitingOfLifter)),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        retry: false,
      })
    ),
  })
  const retry = (): void => {
    // The records read since are from before these writes.
    queryClient.removeQueries({ queryKey: TRAINING_RECORD_KEY })
    for (const { data, refetch } of queries) {
      if (data?.some(({ workoutWrite }) => workoutWrite._tag === 'Failed')) void refetch()
    }
  }
  return {
    writes: queries.flatMap(({ data }) => data ?? []),
    isWriting: queries.some(({ isFetching }) => isFetching),
    error: queries.find(({ error }) => error !== null)?.error ?? null,
    retry,
  }
}

export { useWaitingWorkoutWrites, type WaitingWorkoutWrites }
