import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Load, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import { Array as Arr, DateTime, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  inOneWorkout,
  type LifterRecord,
  squatInKilograms,
  startedLifterRecord,
  made,
  submittedSetsOf,
  withSubmitted,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { LiftProgressView } from './lift-progress-view.tsx'

beforeEach(() => {
  // Pin a zone so dates do not depend on the machine running the suite:
  // workouts start 17:30Z a day apart from Monday 21 September, 10:30 in Los
  // Angeles.
  vi.stubEnv('TZ', 'America/Los_Angeles')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe('LiftProgressView', () => {
  it('should show nothing when no lift has been attempted', () => {
    const { container } = render(
      <LiftProgressView
        {...progressProps(afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} }))}
      />
    )

    expect(container.innerHTML).toBe('')
  })

  it('should say how many workouts are left out of a lift’s progress for want of its ExerciseRequest', () => {
    // The squat's first request is not returned, nor is any in the second render.
    const lifterRecord = afterWorkouts(strongLifts, 2)
    const { rerender } = render(
      <LiftProgressView
        {...progressProps(lifterRecord)}
        exerciseRequests={lifterRecord.exerciseRequests.filter(({ id }) => id !== 'sr-squat')}
      />
    )

    expect(screen.getByRole('status').textContent).toBe(
      '1 workout has a lift whose weight is not known, so it is left out of that lift’s progress.'
    )
    expect(rowButtons().map((button) => button.textContent)).toEqual([
      'SquatOne workout, Sep 2250 lb',
    ])

    rerender(<LiftProgressView {...progressProps(lifterRecord)} exerciseRequests={[]} />)

    expect(screen.getByRole('status').textContent).toBe(
      '2 workouts have a lift whose weight is not known, so they are left out of that lift’s progress.'
    )
    expect(screen.queryByRole('list')).toBeNull()

    rerender(<LiftProgressView {...progressProps(lifterRecord)} />)

    expect(rowButtons()).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('should show both attempts at a lift another app logged in one workout, each at its own load', async () => {
    // Arrange — squat at 45 lb and at 50 lb in one workout
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const user = userEvent.setup()
    render(<LiftProgressView {...progressProps(inOneWorkout(afterWorkouts(strongLifts, 2)))} />)
    const squat = screen.getByRole('button', { name: /^Squat/ })
    expect(squat.textContent).toBe('SquatOne workout, Sep 2150 lb')

    // Act
    await user.click(squat)

    // Assert — a row each, one date under the chart, and React has no two of a key
    expect(attemptRows()).toEqual([
      ['Sep 21, 2026', '50 lb', '5/5/5/5/5', 'Met'],
      ['Sep 21, 2026', '45 lb', '5/5/5/5/5', 'Met'],
    ])
    expect(within(screen.getByRole('img')).getAllByText('Sep 21, 2026')).toHaveLength(1)
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('should show a row per lift attempted, in the order first attempted, with its latest load and how far it moved', () => {
    // Workout A: squat met, bench failed; workout B: squat met, deadlift met.
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 4, 3] },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5], deadlift: [5] },
    })

    render(<LiftProgressView {...progressProps(lifterRecord)} />)

    expect(rowButtons().map((button) => button.textContent)).toEqual([
      'Squat+5 lb since Sep 2150 lb',
      'Bench PressOne workout, Sep 2145 lb',
      'DeadliftOne workout, Sep 2295 lb',
    ])
  })

  it('should open a lift to its chart and the list of every attempt, newest first, met or failed', async () => {
    const user = userEvent.setup()
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 4, 3] },
    })
    render(<LiftProgressView {...progressProps(lifterRecord)} />)
    const squat = screen.getByRole('button', { name: /^Squat/ })
    expect(squat.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('table')).toBeNull()

    await user.click(squat)

    expect(squat.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'Squat load from 45 lb on Sep 21, 2026 to 50 lb on Sep 22, 2026; 1 of 2 attempts failed.'
    )
    expect(attemptRows()).toEqual([
      ['Sep 22, 2026', '50 lb', '5/5/5/4/3', 'Failed'],
      ['Sep 21, 2026', '45 lb', '5/5/5/5/5', 'Met'],
    ])

    await user.click(squat)

    expect(squat.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('should name the set not clean under the reps of an attempt failed by it, and nothing for a clean one', async () => {
    const user = userEvent.setup()
    const afterClean = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    const lifterRecord = withSubmitted({
      lifterRecord: afterClean,
      submitted: submittedSetsOf({
        lifterRecord: afterClean,
        setsByExerciseId: {
          squat: [true, true, true, false, true].map((isClean) => ({
            reps: 5,
            isClean,
            span: Option.none(),
          })),
        },
      }),
    })
    render(<LiftProgressView {...progressProps(lifterRecord)} />)

    await user.click(screen.getByRole('button', { name: /^Squat/ }))

    expect(attemptRows()).toEqual([
      ['Sep 22, 2026', '50 lb', '5/5/5/5/5 set 4 not clean', 'Failed'],
      ['Sep 21, 2026', '45 lb', '5/5/5/5/5', 'Met'],
    ])
  })

  it('should give a date its year only when it is not in the current year', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    render(<LiftProgressView {...progressProps(lifterRecord)} now={() => A_YEAR_LATER} />)

    expect(screen.getByRole('button', { name: /^Squat/ }).textContent).toBe(
      'Squat+5 lb since Sep 21, 202650 lb'
    )
  })

  it('should chart each run of one unit apart, in time order, never converting', async () => {
    // Squat in kg, then StrongLifts in lb, then back to kg.
    const user = userEvent.setup()
    const inKilograms = afterWorkout({
      lifterRecord: startedLifterRecord({
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 40, unit: 'kg' })) },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    const inPounds = afterWorkouts(
      afterTrainingPlanDefinitionChange({
        lifterRecord: inKilograms,
        trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
        startingLoads: StrongLifts5x5.STARTING_LOADS,
      }),
      2
    )
    const backInKilograms = afterWorkouts(
      afterTrainingPlanDefinitionChange({
        lifterRecord: inPounds,
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 45, unit: 'kg' })) },
      }),
      2
    )
    render(<LiftProgressView {...progressProps(backInKilograms)} />)
    const squat = screen.getByRole('button', { name: /^Squat/ })
    expect(squat.textContent).toBe('Squat+2.5 kg since moving to kg on Sep 2447.5 kg')

    await user.click(squat)

    expect(screen.getByText(/^Logged in kg, then lb, then kg:/)).toBeDefined()
    expect(screen.getAllByRole('img').map((chart) => chart.getAttribute('aria-label'))).toEqual([
      'Squat load 40 kg on Sep 21, 2026; 0 of 1 attempts failed.',
      'Squat load from 45 lb on Sep 22, 2026 to 50 lb on Sep 23, 2026; 0 of 2 attempts failed.',
      'Squat load from 45 kg on Sep 24, 2026 to 47.5 kg on Sep 25, 2026; 0 of 2 attempts failed.',
    ])
    expect(attemptRows()).toEqual([
      ['Sep 25, 2026', '47.5 kg', '5/5/5/5/5', 'Met'],
      ['Sep 24, 2026', '45 kg', '5/5/5/5/5', 'Met'],
      ['Sep 23, 2026', '50 lb', '5/5/5/5/5', 'Met'],
      ['Sep 22, 2026', '45 lb', '5/5/5/5/5', 'Met'],
      ['Sep 21, 2026', '40 kg', '5/5/5/5/5', 'Met'],
    ])
  })
})

// Helpers

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** A moment in the year the test workouts are in (2026), and one a year later. */
const LATER_THAT_YEAR = DateTime.unsafeMake('2026-12-01T12:00:00Z')
const A_YEAR_LATER = DateTime.unsafeMake('2027-12-01T12:00:00Z')

/** LiftProgressView props for a lifter's record, read later in the year its workouts are in. */
const progressProps = (lifterRecord: LifterRecord): Parameters<typeof LiftProgressView>[0] => ({
  workoutProcedures: lifterRecord.workoutProcedures,
  exerciseSetObservations: lifterRecord.exerciseSetObservations,
  exerciseRequests: lifterRecord.exerciseRequests,
  now: () => LATER_THAT_YEAR,
})

/** The lifter after `count` workouts with the squat met and nothing else logged. */
const afterWorkouts = (lifterRecord: LifterRecord, count: number): LifterRecord =>
  Arr.makeBy(count, () => [5, 5, 5, 5, 5]).reduce(
    (record, squat) => afterWorkout({ lifterRecord: record, setRepsByExerciseId: { squat } }),
    lifterRecord
  )

/** Each lift's row button, in order. */
const rowButtons = (): readonly HTMLElement[] =>
  within(screen.getByRole('list')).getAllByRole('button')

/** The open attempts table's body rows, as the text of each cell. */
const attemptRows = (): readonly (readonly (string | null)[])[] =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent)
    )
