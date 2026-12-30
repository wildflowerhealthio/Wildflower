import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import {
  ExerciseSetObservation,
  StrongLifts5x5,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import {
  afterWorkout,
  cleanUntimedSetsOf,
  editedInPlace,
  latestSubmittedWorkoutOf,
  type LifterRecord,
  made,
  someOrFail,
  startedLifterRecord,
  submittedSetsOf,
  withCorrected,
  withSetsTimed,
  withSubmitted,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, Either, FastCheck as fc, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { failuresLineOf } from '../planned-workout/failures-line.ts'
import { WorkoutCorrectionView } from './workout-correction-view.tsx'

beforeEach(() => {
  // Workouts start 17:30Z: 10:30 the same day in Los Angeles.
  vi.stubEnv('TZ', 'America/Los_Angeles')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe('WorkoutCorrectionView', () => {
  it('should open on the reps recorded, at the load and failure count from before the workout, with nothing to save', () => {
    // Two failed squat workouts: the second, the latest, was failure 2 of 3.
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 5, 4] },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 4, 3], 'overhead-press': [5, 5] },
    })

    render(<WorkoutCorrectionView {...correctionProps(lifterRecord)} />)

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Correct Workout B · Tue, Sep 22, 2026'
    )
    expect(setLabelsOf('Squat')).toEqual([
      'Squat set 1: 5 of 5 reps',
      'Squat set 2: 5 of 5 reps',
      'Squat set 3: 5 of 5 reps',
      'Squat set 4: 4 of 5 reps',
      'Squat set 5: 3 of 5 reps',
    ])
    expect(setLabelsOf('Overhead Press').slice(1, 3)).toEqual([
      'Overhead Press set 2: 5 of 5 reps',
      'Overhead Press set 3: not done',
    ])
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(screen.queryByRole('button', { current: 'step' })).toBeNull()
    // The loads are those the workout was lifted at: none is the lifter's to change here.
    expect(screen.queryByRole('button', { name: /weight/i })).toBeNull()
    // Nor is there a bar to load: the deadlift's 95 lb would be 25 a side on Today.
    expect(screen.getByText('95 lb')).toBeDefined()
    expect(screen.queryByText(/a side|empty bar|warm-up/i)).toBeNull()
    expect(decisionRowOf('Squat').textContent).toContain('45 lb · 5/5/5/4/3')
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(screen.getByText(/Tap a set to change its reps/)).toBeDefined()
  })

  it('should open on any reps recorded from 0 to 99, and save them as recorded beside a set changed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 99 }), { minLength: 4, maxLength: 4 }),
        async (recordedReps) => {
          const user = userEvent.setup({ delay: null })
          const props = correctionProps(
            afterWorkout({
              lifterRecord: strongLifts,
              setRepsByExerciseId: { squat: [...recordedReps, 5] },
            })
          )
          render(<WorkoutCorrectionView {...props} />)
          try {
            expect(
              within(screen.getByRole('group', { name: 'Squat sets' }))
                .getAllByRole('button')
                .map((button) => button.textContent)
            ).toEqual([...recordedReps, 5].map(String))
            expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)

            await chooseSetReps(user, 'Squat', 5, '4')
            await user.click(screen.getByRole('button', { name: 'Save' }))

            expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
              setsByExerciseId: cleanUntimedSetsOf({ squat: [...recordedReps, 4] }),
              recordedSetsByExerciseId: cleanUntimedSetsOf({
                squat: [...recordedReps, 5],
              }),
            })
          } finally {
            cleanup()
          }
        }
      ),
      { numRuns: numRunsFor({ base: 11 }) }
    )
  })

  it('should word the failures from before the workout as Today does, by where they stand against a deload', () => {
    // Three failed squat workouts at the 45 lb floor, then a fourth, the latest.
    const failedSquat = { squat: [5, 5, 5, 5, 4] }
    const lifterRecord = [failedSquat, failedSquat, failedSquat, failedSquat].reduce(
      (record, setRepsByExerciseId) => afterWorkout({ lifterRecord: record, setRepsByExerciseId }),
      strongLifts
    )
    const props = correctionProps(lifterRecord)
    const squatBefore = someOrFail(
      Arr.head(
        SubmittedWorkout.plannedWorkoutBefore(props.submittedWorkout).plannedWorkoutExercises
      )
    )

    render(<WorkoutCorrectionView {...props} />)

    expect(failuresLineOf(squatBefore)).toBe(
      '3 failures in a row: already at its lowest load, so a failure holds it here'
    )
    expect(screen.getByText(failuresLineOf(squatBefore))).toBeDefined()
  })

  it('should show each decision as the reps entered make it, naming the one it was, and save that correction', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4], 'bench-press': [5, 5, 5, 5, 5] },
    })
    const props = correctionProps(lifterRecord)
    render(<WorkoutCorrectionView {...props} />)
    expect(decisionRowOf('Squat').textContent).toContain('45 lb · 5/5/5/5/4')
    expect(decisionRowOf('Squat').textContent).not.toContain('was')

    // The fifth squat set was five reps, and the bench press was never done past set 4.
    await chooseSetReps(user, 'Squat', 5, '5')
    await chooseSetReps(user, 'Bench Press', 5, 'Not done')

    expect(decisionRowOf('Squat').textContent).toContain('45 lb → 50 lb · 5/5/5/5/5 · was Hold')
    expect(within(decisionRowOf('Squat')).getByRole('status').textContent).toContain('Increase')
    expect(decisionRowOf('Bench Press').textContent).toContain('45 lb · 5/5/5/5 · was Increase')
    expect(decisionRowOf('Barbell Row').textContent).toContain('65 lb · No sets entered')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
      setsByExerciseId: cleanUntimedSetsOf({
        squat: [5, 5, 5, 5, 5],
        'bench-press': [5, 5, 5, 5],
      }),
      recordedSetsByExerciseId: cleanUntimedSetsOf({
        squat: [5, 5, 5, 5, 4],
        'bench-press': [5, 5, 5, 5, 5],
      }),
    })
  })

  it('should not save a workout with no set entered, and say to remove it instead', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5] },
    })
    render(<WorkoutCorrectionView {...correctionProps(lifterRecord)} />)

    await chooseSetReps(user, 'Squat', 1, 'Not done')

    expect(screen.getByText(/A workout needs at least one set/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  })

  it('should show a refusal in place of the decisions, with nothing to save', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5] },
    })
    render(
      <WorkoutCorrectionView
        {...correctionProps(lifterRecord)}
        correct={() => Either.left(new Error('a later workout has started'))}
      />
    )

    await chooseSetReps(user, 'Squat', 1, '4')

    expect(
      within(screen.getByRole('region', { name: 'After Saving' })).getByRole('alert').textContent
    ).toContain('a later workout has started')
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  })

  it('should say the sets were changed elsewhere when a later read holds others, showing them at the lifts not touched and keeping what was entered at the rest', async () => {
    // Arrange: a correction open on squat 5/5/5/5/4 and bench 5/5/5/5/5, the squat's last set put right
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4], 'bench-press': [5, 5, 5, 5, 5] },
    })
    const props = correctionProps(lifterRecord)
    const { rerender } = render(<WorkoutCorrectionView {...props} />)
    await chooseSetReps(user, 'Squat', 5, '5')
    expect(screen.queryByText(/changed somewhere else/)).toBeNull()

    // Act: a later read finds the workout corrected elsewhere, both lifts with other sets
    const correctedElsewhere = withCorrected({
      lifterRecord,
      corrected: made(
        props.correct(cleanUntimedSetsOf({ squat: [5, 5, 3], 'bench-press': [5, 5, 5, 4, 4] }))
      ),
    })
    rerender(<WorkoutCorrectionView {...correctionProps(correctedElsewhere)} />)

    // Assert: the bench press, not touched, shows what is recorded; the squat keeps what was entered
    expect(screen.getByText(/This workout’s sets were changed somewhere else/)).toBeDefined()
    expect(setLabelsOf('Bench Press').slice(3)).toEqual([
      'Bench Press set 4: 4 of 5 reps',
      'Bench Press set 5: 4 of 5 reps',
    ])
    expect(setLabelsOf('Squat').slice(2)).toEqual([
      'Squat set 3: 5 of 5 reps',
      'Squat set 4: 5 of 5 reps',
      'Squat set 5: 5 of 5 reps',
    ])
  })

  it('should say nothing when a later read holds the very sets entered: this correction, saved with its answer lost', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4] },
    })
    const props = correctionProps(lifterRecord)
    const { rerender } = render(<WorkoutCorrectionView {...props} />)
    await chooseSetReps(user, 'Squat', 5, '5')

    const saved = withCorrected({
      lifterRecord,
      corrected: made(props.correct(cleanUntimedSetsOf({ squat: [5, 5, 5, 5, 5] }))),
    })
    rerender(<WorkoutCorrectionView {...correctionProps(saved)} setsFixed />)

    expect(screen.queryByText(/changed somewhere else/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
  })

  describe('with every squat set timed', () => {
    /** Squat 5/5/5/4/3, each set with its own span. */
    const recorded = withSetsTimed(
      afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 4, 3] },
      }),
      [true]
    )
    const squatSetsOf = (lifterRecord: LifterRecord): readonly PlannedWorkout.PerformedSet[] =>
      SubmittedWorkout.performedSetsByExerciseIdOf(latestSubmittedWorkoutOf(lifterRecord))[
        'squat'
      ] ?? []
    const [first, second, third, fourth, fifth] = squatSetsOf(recorded)

    it('should save each set after one marked not done with its own span', async () => {
      const user = userEvent.setup()
      const props = correctionProps(recorded)
      render(<WorkoutCorrectionView {...props} />)

      await chooseSetReps(user, 'Squat', 3, 'Not done')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
        setsByExerciseId: { squat: [first, second, fourth, fifth] },
        recordedSetsByExerciseId: { squat: [first, second, third, fourth, fifth] },
      })
    })

    it('should save a set added with no span, beside one marked not done', async () => {
      const user = userEvent.setup()
      const fourSets = withSetsTimed(
        afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: [5, 5, 4, 3] } }),
        [true]
      )
      const [one, , three, four] = squatSetsOf(fourSets)
      const props = correctionProps(fourSets)
      render(<WorkoutCorrectionView {...props} />)

      await chooseSetReps(user, 'Squat', 2, 'Not done')
      // A press on a set not done enters the reps asked for.
      await user.click(screen.getByRole('button', { name: 'Squat set 5: not done' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
        setsByExerciseId: {
          squat: [one, three, four, { reps: 5, isClean: true, span: Option.none() }],
        },
        recordedSetsByExerciseId: { squat: squatSetsOf(fourSets) },
      })
    })

    it('should have nothing to save once a set marked not done has its reps back', async () => {
      const user = userEvent.setup()
      render(<WorkoutCorrectionView {...correctionProps(recorded)} />)

      await chooseSetReps(user, 'Squat', 4, 'Not done')
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
      await user.click(screen.getByRole('button', { name: 'Squat set 4: not done' }))
      await chooseSetReps(user, 'Squat', 4, '4')

      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    })

    it('should save the same sets again after a save whose answer was lost', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<WorkoutCorrectionView {...correctionProps(recorded)} />)
      await chooseSetReps(user, 'Squat', 3, 'Not done')
      const saved = withCorrected({
        lifterRecord: recorded,
        corrected: made(
          correctionProps(recorded).correct({
            squat: squatSetsOf(recorded).filter((_, setIndex) => setIndex !== 2),
          })
        ),
      })
      const propsOfSaved = correctionProps(saved)
      rerender(<WorkoutCorrectionView {...propsOfSaved} setsFixed />)

      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(screen.queryByText(/changed somewhere else/)).toBeNull()
      expect(propsOfSaved.saveCorrection).toHaveBeenCalledExactlyOnceWith({
        setsByExerciseId: { squat: [first, second, fourth, fifth] },
        recordedSetsByExerciseId: { squat: [first, second, fourth, fifth] },
      })
    })

    it('should say the sets were changed elsewhere when only their spans were', () => {
      const { rerender } = render(<WorkoutCorrectionView {...correctionProps(recorded)} />)

      // Every set as many reps as before, none with its own span any more.
      const untimed = afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 4, 3] },
      })
      rerender(<WorkoutCorrectionView {...correctionProps(untimed)} />)

      expect(screen.getByText(/changed somewhere else/)).toBeDefined()
    })
  })

  it('should save a set recorded as not clean as not clean still, with the reps now entered', async () => {
    // Arrange — squat 5/5/5/5/5, the third not clean
    const user = userEvent.setup()
    const recorded = withSubmitted({
      lifterRecord: strongLifts,
      submitted: submittedSetsOf({
        lifterRecord: strongLifts,
        setsByExerciseId: {
          squat: [5, 5, 5, 5, 5].map((reps, setIndex) => ({
            reps,
            isClean: setIndex !== 2,
            span: Option.none(),
          })),
        },
      }),
    })
    const props = correctionProps(recorded)
    render(<WorkoutCorrectionView {...props} />)

    // Act
    await chooseSetReps(user, 'Squat', 3, '4')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    const clean = { reps: 5, isClean: true, span: Option.none() }
    const notClean = { ...clean, isClean: false }
    expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
      setsByExerciseId: { squat: [clean, clean, { ...notClean, reps: 4 }, clean, clean] },
      recordedSetsByExerciseId: { squat: [clean, clean, notClean, clean, clean] },
    })
  })

  it('should open a set recorded as not clean marked so, and save it unmarked alone, the lift then increasing', async () => {
    // Arrange — squat 5/5/5/5/5, the third not clean: failed, so it held.
    const user = userEvent.setup()
    const clean = { reps: 5, isClean: true, span: Option.none() }
    const notClean = { ...clean, isClean: false }
    const props = correctionProps(
      withSubmitted({
        lifterRecord: strongLifts,
        submitted: submittedSetsOf({
          lifterRecord: strongLifts,
          setsByExerciseId: { squat: [clean, clean, notClean, clean, clean] },
        }),
      })
    )
    render(<WorkoutCorrectionView {...props} />)
    expect(setLabelsOf('Squat')[2]).toBe('Squat set 3: 5 of 5 reps, not clean')
    expect(within(decisionRowOf('Squat')).getByRole('status').textContent).toContain('Hold')
    expect(decisionRowOf('Squat').textContent).toContain('set 3 not clean')
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)

    // Act
    await chooseSetReps(user, 'Squat', 3, 'Not clean')

    // Assert: the squat is now met, and goes up again; the lifts with no sets hold.
    expect(setLabelsOf('Squat')[2]).toBe('Squat set 3: 5 of 5 reps')
    expect(decisionRowOf('Squat').textContent).toContain('45 lb → 50 lb · 5/5/5/5/5 · was Hold')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const squatSets = [clean, clean, clean, clean, clean]
    expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
      setsByExerciseId: { squat: squatSets },
      recordedSetsByExerciseId: { squat: [clean, clean, notClean, clean, clean] },
    })
    const { submitted } = made(props.correct({ squat: squatSets }))
    expect(
      submitted.exerciseRequestProgresses.map(({ decision, next }) => ({
        decision,
        hasNext: Option.isSome(next),
      }))
    ).toEqual([
      { decision: 'increment', hasNext: true },
      { decision: 'hold', hasNext: false },
      { decision: 'hold', hasNext: false },
    ])
  })

  it('should take a set marked not clean alone as a change to save, failing a lift that was met', async () => {
    // Arrange — the squat met, the bench press short on its last set.
    const user = userEvent.setup()
    const props = correctionProps(
      afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 4] },
      })
    )
    render(<WorkoutCorrectionView {...props} />)

    // Act
    await chooseSetReps(user, 'Squat', 2, 'Not clean')
    await chooseSetReps(user, 'Bench Press', 1, 'Not clean')
    await chooseSetReps(user, 'Bench Press', 3, 'Not clean')

    // Assert: the squat fails now; the bench press had failed already.
    expect(setLabelsOf('Squat')[1]).toBe('Squat set 2: 5 of 5 reps, not clean')
    expect(within(decisionRowOf('Squat')).getByRole('status').textContent).toContain('Hold')
    expect(decisionRowOf('Squat').textContent).toContain('set 2 not clean · was Increase')
    expect(within(decisionRowOf('Bench Press')).getByRole('status').textContent).toContain('Hold')
    expect(decisionRowOf('Bench Press').textContent).toContain('sets 1 and 3 not clean')
    expect(decisionRowOf('Bench Press').textContent).not.toContain('was')
    expect(screen.queryByText(/Tap a set to change its reps/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const setOf = (reps: number, isClean: boolean): PlannedWorkout.PerformedSet => ({
      reps,
      isClean,
      span: Option.none(),
    })
    const recordedSetsByExerciseId = cleanUntimedSetsOf({
      squat: [5, 5, 5, 5, 5],
      'bench-press': [5, 5, 5, 5, 4],
    })
    expect(props.saveCorrection).toHaveBeenCalledExactlyOnceWith({
      setsByExerciseId: {
        squat: [setOf(5, true), setOf(5, false), setOf(5, true), setOf(5, true), setOf(5, true)],
        'bench-press': [
          setOf(5, false),
          setOf(5, true),
          setOf(5, false),
          setOf(5, true),
          setOf(4, true),
        ],
      },
      recordedSetsByExerciseId,
    })
  })

  it('should clear a mark with "Not done", and enter the set clean again', async () => {
    // Arrange — squat 5/5/5/5/5, the third not clean
    const user = userEvent.setup()
    const clean = { reps: 5, isClean: true, span: Option.none() }
    const props = correctionProps(
      withSubmitted({
        lifterRecord: strongLifts,
        submitted: submittedSetsOf({
          lifterRecord: strongLifts,
          setsByExerciseId: { squat: [clean, clean, { ...clean, isClean: false }, clean, clean] },
        }),
      })
    )
    render(<WorkoutCorrectionView {...props} />)

    // Act
    await chooseSetReps(user, 'Squat', 3, 'Not done')
    await user.click(screen.getByRole('button', { name: 'Squat set 3: not done' }))

    // Assert
    expect(setLabelsOf('Squat')[2]).toBe('Squat set 3: 5 of 5 reps')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(vi.mocked(props.saveCorrection).mock.calls[0]?.[0].setsByExerciseId).toEqual({
      squat: [clean, clean, clean, clean, clean],
    })
  })

  it('should write a set marked after a set not done as the set it is on the record: the written second', async () => {
    // Arrange — squat 5/5/5/5/5, all clean
    const user = userEvent.setup()
    const props = correctionProps(
      afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] } })
    )
    render(<WorkoutCorrectionView {...props} />)

    // Act — 5 / not done / 5 not clean / 5 / 5
    await chooseSetReps(user, 'Squat', 2, 'Not done')
    await chooseSetReps(user, 'Squat', 3, 'Not clean')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — four sets, numbered as written, the second not clean
    const saved = vi.mocked(props.saveCorrection).mock.calls[0]?.[0]
    if (saved === undefined) throw new Error('nothing saved')
    const { submitted } = made(props.correct(saved.setsByExerciseId))
    expect(submitted.exerciseSetObservations.map(ExerciseSetObservation.isClean)).toEqual([
      true,
      false,
      true,
      true,
    ])
  })

  it('should mark a lift whose next load changes though its decision does not, as after an edit of its rule', () => {
    // Both lifts met and went up 5 lb; the program's squat increment is then made 10 lb.
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] },
    })
    const ruleEdited: LifterRecord = {
      ...lifterRecord,
      trainingPlanDefinition: editedInPlace(lifterRecord.trainingPlanDefinition, {
        incrementOf: (exerciseId, increment) => (exerciseId === 'squat' ? 10 : increment),
      }),
    }

    render(<WorkoutCorrectionView {...correctionProps(ruleEdited)} />)

    expect(decisionRowOf('Squat').textContent).toContain('45 lb → 55 lb · 5/5/5/5/5 · was → 50 lb')
    expect(decisionRowOf('Bench Press').textContent).toContain('45 lb → 50 lb · 5/5/5/5/5')
    expect(decisionRowOf('Bench Press').textContent).not.toContain('was')
  })

  it('should fix the sets, keep Save enabled and show the failure above the actions for a retry', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5] },
    })

    render(
      <WorkoutCorrectionView
        {...correctionProps(lifterRecord)}
        setsFixed
        error={new Error('The server refused the change')}
      />
    )

    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()
    expect(
      screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' }).hasAttribute('disabled')
    ).toBe(true)
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toHaveProperty('disabled', false)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('The server refused the change')
    expect(alert.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
  })

  it('should disable every control while the correction is written, and cancel when asked', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5] },
    })
    const props = correctionProps(lifterRecord)
    const { rerender } = render(<WorkoutCorrectionView {...props} pending saving />)
    expect(screen.getAllByRole('button').map((button) => button.hasAttribute('disabled'))).toEqual(
      screen.getAllByRole('button').map(() => true)
    )
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDefined()

    rerender(<WorkoutCorrectionView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(props.cancelCorrection).toHaveBeenCalledOnce()
  })
})

// Helpers

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** WorkoutCorrectionView props for the latest workout of a lifter's record, its callbacks spies. */
const correctionProps = (
  lifterRecord: LifterRecord
): Parameters<typeof WorkoutCorrectionView>[0] => {
  const submittedWorkout = latestSubmittedWorkoutOf(lifterRecord)
  return {
    submittedWorkout,
    correct: (setsByExerciseId) =>
      SubmittedWorkout.correct({
        submittedWorkout,
        workoutProcedures: lifterRecord.workoutProcedures,
        setsByExerciseId,
        mintId: (idToMint) =>
          idToMint.resourceType === 'Observation'
            ? `set-added-${idToMint.exerciseId}-${idToMint.setIndex}`
            : `sr-added-${idToMint.exerciseId}`,
      }),
    saveCorrection: vi.fn(),
    cancelCorrection: vi.fn(),
  }
}

/** The labels of the named exercise's set buttons, in set order. */
const setLabelsOf = (exerciseName: string): readonly (string | null)[] =>
  within(screen.getByRole('group', { name: `${exerciseName} sets` }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))

/** Open a done set's reps choices, unless they are open, and choose `choice`: a count, "Not clean" or "Not done". */
const chooseSetReps = async (
  user: ReturnType<typeof userEvent.setup>,
  exerciseName: string,
  set: number,
  choice: string
): Promise<void> => {
  if (screen.queryByRole('group', { name: `${exerciseName} set ${set} reps` }) === null)
    await user.click(
      within(screen.getByRole('group', { name: `${exerciseName} sets` })).getByRole('button', {
        name: new RegExp(`^${exerciseName} set ${set}: `),
      })
    )
  await user.click(
    within(screen.getByRole('group', { name: `${exerciseName} set ${set} reps` })).getByRole(
      'button',
      { name: choice }
    )
  )
}

/** The row of the named exercise among the decisions; there must be exactly one. */
const decisionRowOf = (exerciseName: string): HTMLElement => {
  const row = within(screen.getByRole('region', { name: 'After Saving' }))
    .getByText(exerciseName)
    .closest('li')
  if (row === null) throw new Error(`no decision row for ${exerciseName}`)
  return row
}
