import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Load, StrongLifts5x5 } from '@wildflowerhealthio/strength-core-js'
import { made } from '@wildflowerhealthio/strength-core-js/test-helpers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  type LifterRecord,
  squatInKilograms,
  startedLifterRecord,
} from '../strength.test-helpers.ts'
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

  it('should chart a lift logged in two units once per unit, never converting', async () => {
    const user = userEvent.setup()
    const inKilograms = afterWorkout({
      lifterRecord: startedLifterRecord({
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 40, unit: 'kg' })) },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    const lifterRecord = afterWorkout({
      lifterRecord: afterTrainingPlanDefinitionChange({
        lifterRecord: inKilograms,
        trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
        startingLoads: StrongLifts5x5.STARTING_LOADS,
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })
    render(<LiftProgressView {...progressProps(lifterRecord)} />)
    const squat = screen.getByRole('button', { name: /^Squat/ })
    expect(squat.textContent).toBe('SquatOne workout, Sep 22 · earlier in kg45 lb')

    await user.click(squat)

    expect(screen.getByText(/^Logged in kg, then lb/)).toBeDefined()
    expect(screen.getAllByRole('img').map((chart) => chart.getAttribute('aria-label'))).toEqual([
      'Squat load 40 kg on Sep 21, 2026; 0 of 1 attempts failed.',
      'Squat load 45 lb on Sep 22, 2026; 0 of 1 attempts failed.',
    ])
    expect(attemptRows()).toEqual([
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

/** LiftProgressView props for a lifter's record. */
const progressProps = (lifterRecord: LifterRecord): Parameters<typeof LiftProgressView>[0] => ({
  workoutProcedures: lifterRecord.workoutProcedures,
  exerciseSetObservations: lifterRecord.exerciseSetObservations,
  exerciseRequests: lifterRecord.exerciseRequests,
})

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
