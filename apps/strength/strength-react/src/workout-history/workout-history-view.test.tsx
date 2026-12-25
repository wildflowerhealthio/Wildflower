import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseRequest,
  StrongLifts5x5,
  SubmittedWorkout,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import {
  afterLoadChange,
  afterWorkout,
  latestSubmittedWorkoutOf,
  type LifterRecord,
  made,
  progressionCaseArb,
  someOrFail,
  startedLifterRecord,
  withSetsTimed,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { ChangeableLatestWorkout } from './latest-workout-change.ts'
import { WorkoutHistoryView } from './workout-history-view.tsx'

// jsdom has no native `<dialog>`: `showModal` and `close` are modelled as the
// `open` attribute, and the original descriptors are put back after each test.
const dialogMethodDescriptors = (['showModal', 'close'] as const).map(
  (method) =>
    [method, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method)] as const
)

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
  // Pin a UTC-negative zone so nothing depends on the machine running the
  // suite: America/Los_Angeles is UTC-7 in September, so a workout started
  // at 00:30Z on the 23rd started there on the evening of the 22nd.
  vi.stubEnv('TZ', 'America/Los_Angeles')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  for (const [method, descriptor] of dialogMethodDescriptors) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, method)
    else Object.defineProperty(HTMLDialogElement.prototype, method, descriptor)
  }
})

describe('WorkoutHistoryView', () => {
  it('should say so when no workout is completed', () => {
    render(<WorkoutHistoryView {...historyProps(strongLifts)} />)

    expect(screen.getByText(/No workouts yet/)).toBeDefined()
  })

  it('should list each workout newest first, under its day and the local date it started', () => {
    // Workouts start 17:30Z a day apart from Monday 21 September: 10:30 in Los Angeles.
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }),
      setRepsByExerciseId: {},
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(workoutHeadings()).toEqual([
      'Workout B · Tue, Sep 22, 2026',
      'Workout A · Mon, Sep 21, 2026',
    ])
  })

  it('should show each exercise with its load, sets × reps and reps per set, badged met, failed or skipped', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 4, 3], 'bench-press': [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(rowOf('Squat').textContent).toContain('45 lb · 5×5 · 5/5/5/4/3')
    expect(badgeOf('Squat')).toBe('Error: Failed')
    expect(rowOf('Bench Press').textContent).toContain('45 lb · 5×5 · 5/5/5/5/5')
    expect(badgeOf('Bench Press')).toBe('Success: Met')
    expect(rowOf('Barbell Row').textContent).toContain('No sets logged')
    expect(badgeOf('Barbell Row')).toBe('Skipped')
  })

  it('should show the reps per set in the order done when only some sets were timed', () => {
    const lifterRecord = withSetsTimed(
      afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 6, 7, 4, 3] },
      }),
      [true, false, true, true, false]
    )

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    expect(rowOf('Squat').textContent).toContain('45 lb · 5×5 · 5/6/7/4/3')
  })

  it('should keep showing an earlier workout at the load it was done at once that load is changed by hand', () => {
    // Workout A fails the squat at 45 lb; the lifter changes it to 60 lb and meets that in workout B.
    const lifterRecord = afterWorkout({
      lifterRecord: afterLoadChange({
        lifterRecord: afterWorkout({
          lifterRecord: strongLifts,
          setRepsByExerciseId: { squat: [5, 5, 5, 4, 3] },
        }),
        exerciseId: 'squat',
        value: 60,
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} />)

    const [workoutB, workoutA] = screen.getAllByRole('heading', { level: 3 })
    expect([workoutB?.textContent, workoutA?.textContent]).toEqual([
      'Workout B · Tue, Sep 22, 2026',
      'Workout A · Mon, Sep 21, 2026',
    ])
    const [squatInB, squatInA] = screen.getAllByText('Squat').map((name) => name.closest('li'))
    expect(squatInB?.textContent).toContain('60 lb · 5×5 · 5/5/5/5/5')
    expect(squatInB?.textContent).toContain('Met')
    expect(squatInA?.textContent).toContain('45 lb · 5×5 · 5/5/5/4/3')
    expect(squatInA?.textContent).toContain('Failed')
  })

  it('should name a set by its own exercise, unbadged, when its ExerciseRequest is not passed', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<WorkoutHistoryView {...historyProps(lifterRecord)} exerciseRequests={[]} />)

    expect(rowOf('Squat').textContent).toContain('5/5/5/5/5')
    expect(within(rowOf('Squat')).queryByRole('status')).toBeNull()
    expect(screen.queryByText('Bench Press')).toBeNull()
  })

  it('should list every completed workout once, badged as ExerciseRequest.isMetBy judges it', () => {
    fc.assert(
      fc.property(progressionCaseArb, (progressionCase) => {
        render(
          <WorkoutHistoryView
            workoutProcedures={progressionCase.workoutProcedures}
            exerciseSetObservations={progressionCase.exerciseSetObservations}
            exerciseRequests={[progressionCase.exerciseRequest]}
          />
        )
        try {
          const attempts = ExerciseRequest.attemptsAt(
            progressionCase.exerciseRequest,
            progressionCase
          )
          expect(workoutHeadings().length).toBe(
            WorkoutProcedure.completedByStart(progressionCase.workoutProcedures).length
          )
          expect(screen.queryAllByRole('status').map((badge) => badge.textContent?.trim())).toEqual(
            Arr.reverse(attempts).map((attempt) =>
              ExerciseRequest.isMetBy(progressionCase.exerciseRequest, attempt)
                ? 'Success: Met'
                : 'Error: Failed'
            )
          )
        } finally {
          cleanup()
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})

describe('WorkoutHistoryView with a latest workout to change', () => {
  it('should offer Correct and Remove under the latest workout and no other', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    const [latestWorkout, earlierWorkout] = screen
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.closest('div'))
    expect(latestWorkout?.textContent).toMatch(/^Workout B · /)
    expect(within(someOrFail(Option.fromNullable(earlierWorkout))).queryByRole('button')).toBeNull()
    await user.click(
      within(someOrFail(Option.fromNullable(latestWorkout))).getByRole('button', {
        name: 'Correct',
      })
    )
    expect(latestWorkoutChange.startCorrection).toHaveBeenCalledOnce()
  })

  it('should ask before removing, saying each load that goes back and the day due, and remove only once confirmed', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] },
    })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)
    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Remove' }))

    const dialog = screen.getByRole('dialog', { name: 'Remove Workout?' })
    expect(latestWorkoutChange.startRemoval).toHaveBeenCalledOnce()
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      'Workout A · Mon, Sep 21, 2026 and its 10 sets come off your record. Squat goes back to 45 lb and Bench Press goes back to 45 lb, and Workout A is due again.'
    )
    expect(latestWorkoutChange.removeWorkout).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))
    expect(latestWorkoutChange.removeWorkout).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should say no load changes when the workout held every lift', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4] },
    })
    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChangeOf(lifterRecord))}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Remove' }))

    expect(screen.getByRole('dialog').textContent).toContain(
      'and its 5 sets come off your record. No load changes, and Workout A is due again.'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should say why, with no action, when the workout can no longer be changed', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          kind: 'unchangeable',
          procedureId: 'workout-0',
          whyNot: 'A later workout has started, so this one can no longer be changed.',
        })}
      />
    )

    expect(
      screen.getByText('A later workout has started, so this one can no longer be changed.')
    ).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('should close the question for good once the workout can no longer be changed, so only a tap opens it again', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })
    const latestWorkoutChange = latestWorkoutChangeOf(lifterRecord)
    const { rerender } = render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getByRole('dialog')).toBeDefined()

    // A later read refuses the removal, then another allows it again.
    rerender(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          kind: 'unchangeable',
          procedureId: latestWorkoutChange.procedureId,
          whyNot: 'A later workout has started.',
        })}
      />
    )
    rerender(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some(latestWorkoutChange)}
      />
    )

    expect(screen.getByRole('button', { name: 'Remove' })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should show a failed removal above the actions, both disabled while a write is under way', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <WorkoutHistoryView
        {...historyProps(lifterRecord)}
        latestWorkoutChange={Option.some({
          ...latestWorkoutChangeOf(lifterRecord),
          pending: true,
          error: new Error('The server refused the change'),
        })}
      />
    )

    const alert = screen.getByRole('alert')
    const [correct, remove] = screen.getAllByRole('button')
    expect(alert.textContent).toContain('The server refused the change')
    expect([correct?.textContent, remove?.textContent]).toEqual(['Correct', 'Remove'])
    expect([correct, remove].map((button) => button?.hasAttribute('disabled'))).toEqual([
      true,
      true,
    ])
    expect(
      alert.compareDocumentPosition(someOrFail(Option.fromNullable(correct))) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
  })
})

// Helpers

/** The latest workout of a lifter's record as one to correct or remove, its callbacks spies. */
const latestWorkoutChangeOf = (lifterRecord: LifterRecord): ChangeableLatestWorkout => {
  const submittedWorkout = latestSubmittedWorkoutOf(lifterRecord)
  return {
    kind: 'changeable',
    procedureId: submittedWorkout.workoutProcedure.id,
    submittedWorkout,
    removed: made(
      SubmittedWorkout.remove({
        submittedWorkout,
        workoutProcedures: lifterRecord.workoutProcedures,
      })
    ),
    startRemoval: vi.fn(),
    startCorrection: vi.fn(),
    removeWorkout: vi.fn(),
    pending: false,
  }
}

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** WorkoutHistoryView props for a lifter's record. */
const historyProps = (lifterRecord: LifterRecord): Parameters<typeof WorkoutHistoryView>[0] => ({
  workoutProcedures: lifterRecord.workoutProcedures,
  exerciseSetObservations: lifterRecord.exerciseSetObservations,
  exerciseRequests: lifterRecord.exerciseRequests,
})

/** The workout headings, in order. */
const workoutHeadings = (): readonly (string | null)[] =>
  screen.queryAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)

/** The row of the named exercise; there must be exactly one. */
const rowOf = (exerciseName: string): HTMLElement => {
  const row = screen.getByText(exerciseName).closest('li')
  if (row === null) throw new Error(`no row for ${exerciseName}`)
  return row
}

/** The badge text of the named exercise's row, with its tone's screen-reader prefix. */
const badgeOf = (exerciseName: string): string | undefined =>
  within(rowOf(exerciseName)).getByRole('status').textContent?.trim()
