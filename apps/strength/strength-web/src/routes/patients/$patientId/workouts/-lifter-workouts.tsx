import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ErrorBanner, PartialBanner } from '@wildflowerhealthio/react-tundraish'
import { ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import type { PlannedWorkout, SubmittedWorkout } from '@wildflowerhealthio/strength-core'
import {
  type LatestWorkoutChange,
  LiftProgressView,
  WorkoutCorrectionView,
  WorkoutHistoryView,
} from '@wildflowerhealthio/strength-react'
import type { TrainingRecord, WorkoutHistory } from '@wildflowerhealthio/strength-record'
import { Either, Match, Option, pipe } from 'effect'
import { type JSX, useMemo, useState } from 'react'

import { type LifterRecord, useLifterRecord } from '../-lifter-tab.tsx'
import { now } from '../../../../clock.ts'
import { workoutCorrectionIdMinter } from '../../../../ids/workout-correction-id-minter.ts'
import { trainingRecordQueryOf, workoutHistoryQueryOf } from '../../../../record/record-queries.ts'
import { strengthKeyOf, type StrengthSession } from '../../../../session/strength-session.ts'
import {
  TransactionNotAccepted,
  useStrengthTransactionWrite,
  useStrengthWriting,
} from '../../../../session/use-strength-write.ts'
import {
  type CorrectionShown,
  correctionOf,
  latestChangeableWorkoutOf,
  latestProcedureIdOf,
  RecordNotReadBeforeChange,
  type RecordRead,
  removalOf,
  resourcesOfWorkoutChange,
  sentenceOf,
  type WorkoutChange,
  WorkoutChangeRefused,
  type WorkoutShown,
} from './-workout-change.ts'

/**
 * A correction of a workout, open on the page: the workout as the last read
 * that held it as the latest found it, which is what the form shows;
 * the program it was the latest workout of; the `mintId` that names what
 * the correction adds, the same on every attempt; and whether a write of it
 * has gone unanswered, so that it may already be saved.
 */
interface OpenCorrection {
  readonly submittedWorkout: SubmittedWorkout.Type
  readonly trainingPlanDefinitionUrl: string
  readonly mintId: (idToMint: SubmittedWorkout.IdToMint) => string
  /**
   * A write of the correction got no answer and none since has been
   * answered: the sets stay fixed. An attempt that fails before it writes
   * (its read failed) answers nothing, and leaves this as it is.
   */
  readonly mayAlreadyBeSaved: boolean
}

/** Whether a write failed with nothing to say what the server did, so it may have landed. */
const mayHaveBeenWritten = (writeError: unknown): boolean =>
  writeError instanceof TransactionNotAccepted && writeError.mayHaveBeenWritten

/**
 * The lifter's record read from the server now, whatever is cached: the
 * training record and the workout history, each put in the cache the
 * screens read, so they show what was found.
 */
const useReadRecordAfresh = (session: StrengthSession): (() => Promise<RecordRead>) => {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.query({
        ...trainingRecordQueryOf(session.runAuthed, session.patientId),
        staleTime: 0,
      }),
      queryClient.query({
        ...workoutHistoryQueryOf(session.runAuthed, session.patientId),
        staleTime: 0,
      }),
    ]).then(([trainingRecord, workoutHistory]) => ({
      trainingPlanDefinition: Option.map(
        trainingRecord.current,
        ({ trainingPlanDefinition }) => trainingPlanDefinition
      ),
      workoutHistory,
    }))
}

/** Props for {@link ChangeableWorkouts}. */
interface ChangeableWorkoutsProps {
  readonly session: StrengthSession
  /** The lifter's training record: the latest workout under the program it names, when it names one, is the one that can be changed. */
  readonly trainingRecord: TrainingRecord
  readonly workoutHistory: WorkoutHistory
}

/**
 * The lifter's workouts with the latest one under their program open to a
 * correction or a removal: `WorkoutHistoryView` offers "Correct" and
 * "Remove" on it, "Correct" opens `WorkoutCorrectionView` in place of the
 * lists, and what `SubmittedWorkout.correct` or `remove` returns is written
 * as one transaction.
 *
 * @remarks
 * What the page shows is a cached read, which may be minutes old. So every
 * attempt — "Remove workout" in the dialog and every "Save", a retry too —
 * first reads the training record and the workout history from the server
 * and waits for both, then judges the change on what that read found
 * (`-workout-change.ts`) and writes what it then makes; nothing an earlier
 * attempt or the page worked out is sent. A read that fails writes nothing
 * (`RecordNotReadBeforeChange`); a change the fresh record refuses writes
 * nothing and says why (`WorkoutChangeRefused`). Tapping "Correct" or
 * "Remove" reads afresh too, with the controls disabled until it lands, so
 * what is shown and confirmed is current.
 *
 * That leaves the time between an attempt's read and its write, a request
 * apart: a workout submitted from another device inside it is still written
 * over. Only a precondition on the write (`If-Match` on each entry, which
 * `fhir-r4`'s bundle writer does not send) closes it.
 *
 * Every refusal is worded by `sentenceOf`, and every failed attempt has a
 * place to say so: a correction's above its actions, or, when the record as
 * shown refuses it too, where its decisions would be; a removal's above the
 * latest workout's actions, or above the lists when none is offered, unless
 * the line in place of that workout's actions already says the same. A
 * refusal that only answers a stale screen (the workout corrected, or the
 * program edited, since it was shown) is always said above the actions: the
 * read that met it has by then put the record on the page, and the same
 * save is judged anew.
 *
 * A transaction lands whole or not at all, so an attempt after an answer
 * that never came meets either the workout as it was, and writes the change
 * again, or the change already there: a correction to the reps recorded
 * rewrites each resource as it is, and a removed workout is refused as no
 * longer on the record. After a refusal nothing was written, and a
 * correction's sets stay open to change; after no answer they are fixed
 * until a write is answered.
 */
const ChangeableWorkouts = ({
  session,
  trainingRecord,
  workoutHistory,
}: ChangeableWorkoutsProps): JSX.Element => {
  const readRecordAfresh = useReadRecordAfresh(session)
  const changeWrite = useStrengthTransactionWrite(
    session,
    'workout-change',
    (workoutChange: WorkoutChange) =>
      readRecordAfresh()
        .catch((cause: unknown) => Promise.reject(new RecordNotReadBeforeChange({ cause })))
        .then((recordRead) =>
          Either.match(resourcesOfWorkoutChange(workoutChange, recordRead), {
            onLeft: (refused) => Promise.reject(refused),
            onRight: (resources) => Promise.resolve(resources),
          })
        )
  )
  // Under the lifter's key, so the controls wait on it as on a write. A read
  // that fails here is said by the read lines, and by the attempt's own read.
  const recordRefresh = useMutation({
    mutationKey: [...strengthKeyOf(session.patientId), 'workout-change-refresh'],
    mutationFn: readRecordAfresh,
  })
  const writing = useStrengthWriting(session)
  /** The id of the `Procedure` of the workout whose removal was last attempted. */
  const [removalProcedureId, setRemovalProcedureId] = useState<Option.Option<string>>(Option.none())
  const [openCorrection, setOpenCorrection] = useState<Option.Option<OpenCorrection>>(Option.none())
  // One value per read: an open correction keeps the workout it last read by identity.
  const { current: currentTraining } = trainingRecord
  const recordRead = useMemo(
    (): RecordRead => ({
      trainingPlanDefinition: Option.map(
        currentTraining,
        ({ trainingPlanDefinition }) => trainingPlanDefinition
      ),
      workoutHistory,
    }),
    [currentTraining, workoutHistory]
  )
  const latestChangeableWorkout = useMemo(() => latestChangeableWorkoutOf(recordRead), [recordRead])

  if (Option.isSome(openCorrection)) {
    const { mintId, trainingPlanDefinitionUrl, mayAlreadyBeSaved } = openCorrection.value
    const procedureId = openCorrection.value.submittedWorkout.workoutProcedure.id
    // The workout as this read holds it, while it is still the latest and
    // read whole; else as the last read that did hold it left it. Kept, so
    // the form is never handed an older version of the workout than it has
    // shown: it takes any other version for a later read.
    const submittedWorkout = pipe(
      Either.getOrElse(latestChangeableWorkout, (): Option.Option<SubmittedWorkout.Type> =>
        Option.none()
      ),
      Option.filter(({ workoutProcedure }) => workoutProcedure.id === procedureId),
      Option.getOrElse(() => openCorrection.value.submittedWorkout)
    )
    if (submittedWorkout !== openCorrection.value.submittedWorkout)
      setOpenCorrection(Option.some({ ...openCorrection.value, submittedWorkout }))
    const correctionOfReps = (
      setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId,
      shown: Option.Option<CorrectionShown>
    ): Extract<WorkoutChange, { readonly kind: 'correction' }> => ({
      kind: 'correction',
      procedureId,
      trainingPlanDefinitionUrl,
      setRepsByExerciseId,
      mintId,
      shown,
    })
    return (
      <WorkoutCorrectionView
        submittedWorkout={submittedWorkout}
        correct={(setRepsByExerciseId) =>
          Either.mapLeft(
            correctionOf(correctionOfReps(setRepsByExerciseId, Option.none()), recordRead),
            (refusal) => new Error(sentenceOf(refusal, recordRead))
          )
        }
        saveCorrection={({ setRepsByExerciseId, recordedSetRepsByExerciseId }) => {
          changeWrite.mutate(
            correctionOfReps(
              setRepsByExerciseId,
              // What the lifter saw: these recorded sets, and decisions by this program's rules.
              Option.some({
                trainingPlanDefinition: submittedWorkout.trainingPlanDefinition,
                recordedSetRepsByExerciseId,
              })
            ),
            {
              onSuccess: () => {
                setOpenCorrection(Option.none())
              },
              onError: (writeError) => {
                setOpenCorrection(
                  Option.map((correction) => ({
                    ...correction,
                    mayAlreadyBeSaved:
                      mayHaveBeenWritten(writeError) ||
                      (writeError instanceof RecordNotReadBeforeChange &&
                        correction.mayAlreadyBeSaved),
                  }))
                )
              },
            }
          )
        }}
        cancelCorrection={() => {
          changeWrite.reset()
          setOpenCorrection(Option.none())
        }}
        pending={writing}
        saving={changeWrite.isPending}
        setsFixed={mayAlreadyBeSaved && !writing}
        // A refusal that stands on the record just read shows, in the same
        // words, where the decisions would.
        error={
          changeWrite.error instanceof WorkoutChangeRefused && changeWrite.error.standsOnRecord
            ? null
            : changeWrite.error
        }
      />
    )
  }

  /** The latest workout under the lifter's program, whether it can be changed or not, when the history shows one. */
  const latestProcedureId = latestProcedureIdOf(latestChangeableWorkout)

  /** Why the last removal attempted failed; `null` when none was, it did not, or it has since landed. */
  const removalError =
    Option.isNone(removalProcedureId) ||
    // An answer that never came is about the workout it was sent for: once
    // that one is no longer the latest, the removal landed.
    (mayHaveBeenWritten(changeWrite.error) &&
      !Option.exists(latestProcedureId, (procedureId) =>
        Option.contains(removalProcedureId, procedureId)
      ))
      ? null
      : changeWrite.error

  /**
   * The latest workout as the history shows it: open to both changes, or
   * with why it is open to neither.
   */
  const latestWorkoutAsShown: Option.Option<LatestWorkoutChange> = Either.match(
    latestChangeableWorkout,
    {
      onLeft: (notRead): Option.Option<LatestWorkoutChange> =>
        notRead._tag === 'LatestWorkoutNotReadWhole'
          ? Option.some({
              kind: 'unchangeable',
              procedureId: notRead.workoutProcedure.id,
              whyNot: sentenceOf(notRead, recordRead),
            })
          : Option.none(),
      onRight: Option.map((submittedWorkout): LatestWorkoutChange => {
        const workoutShown: WorkoutShown = {
          procedureId: submittedWorkout.workoutProcedure.id,
          trainingPlanDefinitionUrl: submittedWorkout.trainingPlanDefinition.url,
        }
        return Either.match(removalOf(workoutShown, recordRead), {
          onLeft: (refusal): LatestWorkoutChange => ({
            kind: 'unchangeable',
            procedureId: workoutShown.procedureId,
            whyNot: sentenceOf(refusal, recordRead),
          }),
          onRight: (removed): LatestWorkoutChange => ({
            kind: 'changeable',
            procedureId: workoutShown.procedureId,
            submittedWorkout,
            removed,
            startRemoval: () => {
              recordRefresh.mutate()
            },
            startCorrection: () => {
              changeWrite.reset()
              setRemovalProcedureId(Option.none())
              setOpenCorrection(
                Option.some({
                  submittedWorkout,
                  trainingPlanDefinitionUrl: workoutShown.trainingPlanDefinitionUrl,
                  mintId: workoutCorrectionIdMinter(submittedWorkout),
                  mayAlreadyBeSaved: false,
                })
              )
              recordRefresh.mutate()
            },
            removeWorkout: () => {
              setRemovalProcedureId(Option.some(workoutShown.procedureId))
              changeWrite.mutate(
                { kind: 'removal', ...workoutShown },
                {
                  onSuccess: () => {
                    setRemovalProcedureId(Option.none())
                  },
                }
              )
            },
            pending: writing,
          }),
        })
      }),
    }
  )
  const latestWorkoutChange = Option.map(
    latestWorkoutAsShown,
    (latestWorkout): LatestWorkoutChange => ({
      ...latestWorkout,
      // The line in place of this workout's actions already says, in the
      // same words, why its removal was refused.
      error:
        removalError instanceof WorkoutChangeRefused &&
        removalError.standsOnRecord &&
        latestWorkout.kind === 'unchangeable' &&
        Option.contains(removalProcedureId, latestWorkout.procedureId)
          ? null
          : removalError,
    })
  )

  return (
    <>
      {Either.getLeft(latestChangeableWorkout).pipe(
        Option.filter((notRead) => notRead._tag === 'HistoryNotWhollyRead'),
        Option.map((historyNotWhollyRead) => (
          <PartialBanner key="not-wholly-read">
            {sentenceOf(historyNotWhollyRead, recordRead)}
          </PartialBanner>
        )),
        Option.getOrNull
      )}
      {Option.isNone(latestWorkoutChange) ? <ErrorBanner error={removalError} /> : null}
      <LiftProgressView
        workoutProcedures={workoutHistory.workoutProcedures}
        exerciseSetObservations={workoutHistory.exerciseSetObservations}
        exerciseRequests={workoutHistory.exerciseRequests}
        now={now}
      />
      <WorkoutHistoryView
        workoutProcedures={workoutHistory.workoutProcedures}
        exerciseSetObservations={workoutHistory.exerciseSetObservations}
        exerciseRequests={workoutHistory.exerciseRequests}
        latestWorkoutChange={latestWorkoutChange}
      />
    </>
  )
}

/**
 * A lifter's workouts: `LiftProgressView`, each lift's load over them, above
 * `WorkoutHistoryView`. Once the lifter's training record is read, the
 * latest workout under the program it names can be corrected or removed
 * ({@link ChangeableWorkouts}, which stays up when that program changes or
 * ends, so a change open over it can say so); while it is first read, the
 * workouts only read.
 *
 * @remarks
 * A training record read that failed is said above the workouts, as Today
 * and Plan say it: it is why nothing can be corrected or removed. When it is
 * a later read that failed, the record last read still names the program,
 * so a change open over it stays open.
 */
const LifterWorkouts = ({
  workoutHistory,
}: {
  readonly workoutHistory: WorkoutHistory
}): JSX.Element => {
  const lifterRecordRead = useLifterRecord()
  const lifterRecord = Match.value(lifterRecordRead).pipe(
    Match.when({ kind: 'read' }, (read): Option.Option<LifterRecord> => Option.some(read)),
    Match.when({ kind: 'failed' }, ({ lastRead }) => lastRead),
    Match.when({ kind: 'loading' }, () => Option.none()),
    Match.exhaustive
  )
  return (
    <>
      {lifterRecordRead.kind === 'failed' ? (
        <ReadFailureLine subject="your training" error={lifterRecordRead.error} />
      ) : null}
      {pipe(
        lifterRecord,
        Option.map(({ session, trainingRecord }) => (
          <ChangeableWorkouts
            key="workouts"
            session={session}
            trainingRecord={trainingRecord}
            workoutHistory={workoutHistory}
          />
        )),
        Option.getOrElse(() => (
          <>
            <LiftProgressView
              workoutProcedures={workoutHistory.workoutProcedures}
              exerciseSetObservations={workoutHistory.exerciseSetObservations}
              exerciseRequests={workoutHistory.exerciseRequests}
              now={now}
            />
            <WorkoutHistoryView
              workoutProcedures={workoutHistory.workoutProcedures}
              exerciseSetObservations={workoutHistory.exerciseSetObservations}
              exerciseRequests={workoutHistory.exerciseRequests}
            />
          </>
        ))
      )}
    </>
  )
}

export { LifterWorkouts }
