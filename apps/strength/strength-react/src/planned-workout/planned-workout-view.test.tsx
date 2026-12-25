import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseConcept,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import {
  made,
  startingLoadsAtFloorOf,
  SUBJECT,
  trainingPlanDefinitionArb,
  afterWorkout,
  plannedWorkoutOf,
  startedLifterRecord,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime, FastCheck as fc, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  PlannedWorkoutView,
  type PlannedWorkoutViewProps,
  type WorkoutEntry,
  type WorkoutSubmission,
} from './planned-workout-view.tsx'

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
})

afterEach(() => {
  cleanup()
  for (const [method, descriptor] of dialogMethodDescriptors) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, method)
    else Object.defineProperty(HTMLDialogElement.prototype, method, descriptor)
  }
})

describe('PlannedWorkoutView', () => {
  it('should show workout A with its lifts, loads and sets × reps when nothing is done yet', () => {
    render(<PlannedWorkoutView {...plannedWorkoutProps()} />)

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Workout A')
    expect(exerciseHeadings()).toEqual(['Squat', 'Bench Press', 'Barbell Row'])
    expect(exerciseCard('Barbell Row').textContent).toContain('65 lb · 5×5')
  })

  it('should show workout B once workout A is done', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <PlannedWorkoutView
        {...plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(lifterRecord) })}
      />
    )

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Workout B')
    expect(exerciseHeadings()).toEqual(['Squat', 'Overhead Press', 'Deadlift'])
    expect(exerciseCard('Deadlift').textContent).toContain('95 lb · 1×5')
  })

  it('should start every set not done, and submit nothing until a set is entered', () => {
    render(<PlannedWorkoutView {...plannedWorkoutProps()} />)

    expect(
      within(setGroup('Squat'))
        .getAllByRole('button')
        .map((setButton) => setButton.getAttribute('aria-label'))
    ).toEqual([
      'Squat set 1: not done',
      'Squat set 2: not done',
      'Squat set 3: not done',
      'Squat set 4: not done',
      'Squat set 5: not done',
    ])
    expect(submitButton()).toHaveProperty('disabled', true)
  })

  it('should enter the reps asked for, take one off per tap, and make a set not done after 0', async () => {
    const user = userEvent.setup()
    render(<PlannedWorkoutView {...plannedWorkoutProps()} />)
    const setButton = screen.getByRole('button', { name: 'Squat set 2: not done' })

    await user.click(setButton)
    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: 5 of 5 reps')
    await user.pointer(
      Array.from({ length: 5 }, () => ({ keys: '[MouseLeft]', target: setButton }))
    )
    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: 0 of 5 reps')
    await user.click(setButton)
    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: not done')
  })

  it('should submit in one tap, without asking, once every set is entered', async () => {
    // Arrange: the clock reads the first set's time, then the submit's.
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const now = vi
      .fn<() => DateTime.Utc>()
      .mockReturnValueOnce(firstSetAt)
      .mockReturnValueOnce(submittedAt)
    render(<PlannedWorkoutView {...plannedWorkoutProps({ onSubmit, now })} />)
    await tapEachSet('Squat', [1, 1, 1, 3, 1])
    await tapEachSet('Bench Press', [1, 1, 1, 1, 1])
    await tapEachSet('Barbell Row', [1, 1, 1, 1, 6])

    // Act
    await user.click(submitButton())

    // Assert: a set entered at fewer reps, or at 0, is entered all the same.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({
      setRepsByExerciseId: {
        squat: [5, 5, 5, 3, 5],
        'bench-press': [5, 5, 5, 5, 5],
        'barbell-row': [5, 5, 5, 5, 0],
      },
      start: firstSetAt,
      end: submittedAt,
    })
  })

  it('should ask before submitting with sets not entered, saying how many, and submit on "Finish workout"', async () => {
    // Arrange: the clock reads the first set's time, then the confirmation's.
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const now = vi
      .fn<() => DateTime.Utc>()
      .mockReturnValueOnce(firstSetAt)
      .mockReturnValueOnce(submittedAt)
    render(<PlannedWorkoutView {...plannedWorkoutProps({ onSubmit, now })} />)
    await tapEachSet('Squat', [1, 1, 1, 3, 1])
    await tapEachSet('Bench Press', [1, 1])

    // Act: "Submit workout" only asks.
    await user.click(submitButton())

    // Assert: three bench press sets and the barbell row's five are missing.
    const dialog = screen.getByRole('dialog', { name: 'Finish Workout?' })
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      '8 sets not entered. Finish the workout anyway?'
    )
    expect(onSubmit).not.toHaveBeenCalled()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Finish workout' }))

    // Assert: the squat's fourth set is 3 reps, the bench press stops at two
    // sets, and the barbell row, with none entered, is left out.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({
      setRepsByExerciseId: { squat: [5, 5, 5, 3, 5], 'bench-press': [5, 5] },
      start: firstSetAt,
      end: submittedAt,
    })
  })

  it('should submit nothing and keep the sets entered when the lifter cancels, and count one set as "1 set"', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    render(<PlannedWorkoutView {...plannedWorkoutProps({ onSubmit })} />)
    await tapEachSet('Squat', [1, 1, 1, 1, 1])
    await tapEachSet('Bench Press', [1, 1, 1, 1, 1])
    await tapEachSet('Barbell Row', [1, 1, 1, 1])
    await user.click(submitButton())
    const dialog = screen.getByRole('dialog', { name: 'Finish Workout?' })
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      '1 set not entered. Finish the workout anyway?'
    )

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    // Assert: back at the sets, the last one still to enter.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Barbell Row set 4: 5 of 5 reps' })).toBeDefined()

    // Act: entering it leaves nothing to ask about.
    await user.click(screen.getByRole('button', { name: 'Barbell Row set 5: not done' }))
    await user.click(submitButton())

    // Assert
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('should say how far a lift is from a deload once it has failed at its load', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: [5, 5, 5, 4, 3], 'bench-press': [5, 5, 5, 5, 5] },
      }),
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 4] },
    })

    render(
      <PlannedWorkoutView
        {...plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(lifterRecord) })}
      />
    )

    expect(exerciseCard('Squat').textContent).toContain('Failure 2 of 3 before a deload')
    expect(exerciseCard('Bench Press').textContent).toContain('50 lb · 5×5')
    expect(exerciseCard('Bench Press').textContent).not.toContain('Failure')
  })

  it('should disable every set button and the submit action while the workout is written', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<PlannedWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(<PlannedWorkoutView {...props} pending />)

    const buttons = screen.getAllByRole('button')
    expect(buttons.length).toBe(5 + 5 + 5 + 1)
    for (const button of buttons) expect(button).toHaveProperty('disabled', true)
  })

  it('should disable every set button but keep the submit action while the sets are fixed', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<PlannedWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(<PlannedWorkoutView {...props} setsFixed />)

    const setButtons = ['Squat', 'Bench Press', 'Barbell Row'].flatMap((exerciseName) =>
      within(setGroup(exerciseName)).getAllByRole('button')
    )
    expect(setButtons.length).toBe(5 + 5 + 5)
    for (const setButton of setButtons) expect(setButton).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty('disabled', false)
    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()
  })

  it('should submit fixed sets again without asking about the sets not entered', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const props = plannedWorkoutProps({ onSubmit })
    const { rerender } = render(<PlannedWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))
    rerender(<PlannedWorkoutView {...props} setsFixed />)

    await user.click(screen.getByRole('button', { name: 'Submit workout' }))

    expect(onSubmit).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should show a failed write in an alert', () => {
    render(<PlannedWorkoutView {...plannedWorkoutProps({ error: 'The server is unreachable' })} />)

    expect(screen.getByRole('alert').textContent).toContain('The server is unreachable')
  })

  it('should start over with nothing entered once another workout is planned', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<PlannedWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(
      <PlannedWorkoutView
        {...props}
        plannedWorkout={plannedWorkoutOf(
          afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: [5] } })
        )}
      />
    )

    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
  })

  it('should carry on from a resumed entry, hand back each change, and submit from its start', async () => {
    const user = userEvent.setup()
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const notDone = Option.none<number>()
    const resumedEntry: WorkoutEntry = {
      enteredSetRepsByExerciseId: {
        squat: [Option.some(5), Option.some(4), notDone, notDone, notDone],
      },
      start: Option.some(resumedStart),
    }
    render(
      <PlannedWorkoutView
        {...plannedWorkoutProps({
          resumedEntry: Option.some(resumedEntry),
          onEntryChange,
          onSubmit,
          now: () => submittedAt,
        })}
      />
    )
    expect(screen.getByRole('button', { name: 'Squat set 2: 4 of 5 reps' })).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Squat set 3: not done' }))
    await user.click(submitButton())
    await user.click(finishWorkoutButton())

    expect(onEntryChange.mock.calls).toEqual([
      [
        {
          enteredSetRepsByExerciseId: {
            squat: [Option.some(5), Option.some(4), Option.some(5), notDone, notDone],
          },
          start: Option.some(resumedStart),
        },
      ],
    ])
    expect(onSubmit.mock.calls).toEqual([
      [{ setRepsByExerciseId: { squat: [5, 4, 5] }, start: resumedStart, end: submittedAt }],
    ])
  })

  it('should start the workout again once every set is tapped back to not done', async () => {
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    let clock = resumedStart
    render(
      <PlannedWorkoutView {...plannedWorkoutProps({ onEntryChange, onSubmit, now: () => clock })} />
    )

    // A set entered, then tapped round to 0 and back to not done
    await tapEachSet('Squat', [7])
    expect(onEntryChange.mock.lastCall).toEqual([
      {
        enteredSetRepsByExerciseId: { squat: Arr.replicate(Option.none(), 5) },
        start: Option.none(),
      },
    ])
    clock = firstSetAt
    await tapEachSet('Squat', [1])
    clock = submittedAt
    const user = userEvent.setup()
    await user.click(submitButton())
    await user.click(finishWorkoutButton())

    expect(onSubmit.mock.calls).toEqual([
      [{ setRepsByExerciseId: { squat: [5] }, start: firstSetAt, end: submittedAt }],
    ])
  })

  it("should submit what PlannedWorkout.submit takes, every lift met, for any plan's first workout", async () => {
    await fc.assert(
      fc.asyncProperty(trainingPlanDefinitionArb, async (trainingPlanDefinition) => {
        // No timer between pointer actions: a plan of many sets is many taps.
        const user = userEvent.setup({ delay: null })
        const plannedWorkout = plannedWorkoutOf(
          startedLifterRecord({
            trainingPlanDefinition,
            startingLoads: startingLoadsAtFloorOf(trainingPlanDefinition),
          })
        )
        const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
        render(<PlannedWorkoutView {...plannedWorkoutProps({ plannedWorkout, onSubmit })} />)
        try {
          // Act: one tap per set enters the reps asked for.
          await user.pointer(
            plannedWorkout.plannedWorkoutExercises.flatMap((plannedWorkoutExercise) =>
              within(setGroup(nameOf(plannedWorkoutExercise)))
                .getAllByRole('button')
                .map((target) => ({ keys: '[MouseLeft]', target }))
            )
          )
          await user.click(submitButton())

          // Assert
          expect(exerciseHeadings()).toEqual(plannedWorkout.plannedWorkoutExercises.map(nameOf))
          const workoutSubmission = onSubmit.mock.calls[0]?.[0]
          if (workoutSubmission === undefined) throw new Error('nothing submitted')
          const submitted = made(
            PlannedWorkout.submit({
              ...workoutSubmission,
              plannedWorkout,
              subject: SUBJECT,
              mintId: (idToMint) => JSON.stringify(idToMint),
            })
          )
          expect(submitted.exerciseRequestProgresses.map(({ decision }) => decision)).toEqual(
            Arr.map(plannedWorkout.plannedWorkoutExercises, () => 'increment')
          )
        } finally {
          cleanup()
        }
      }),
      { numRuns: numRunsFor({ base: 11 }) }
    )
  })
})

// Helpers

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

const resumedStart = DateTime.unsafeMake('2026-09-21T17:10:00Z')
const firstSetAt = DateTime.unsafeMake('2026-09-21T17:30:00Z')
const submittedAt = DateTime.unsafeMake('2026-09-21T18:20:00Z')

/** PlannedWorkoutView props for StrongLifts' first workout, the clock at `firstSetAt`, with overrides. */
const plannedWorkoutProps = (
  overrides: Partial<PlannedWorkoutViewProps> = {}
): PlannedWorkoutViewProps => ({
  plannedWorkout: plannedWorkoutOf(strongLifts),
  now: () => firstSetAt,
  onSubmit: () => undefined,
  ...overrides,
})

/** A planned exercise's name. */
const nameOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): string =>
  ExerciseConcept.nameOf(
    TrainingPlanDefinition.Exercise.exerciseConceptOf(
      plannedWorkoutExercise.trainingPlanDefinitionExercise
    )
  )

/** Taps the named exercise's sets in order, the Nth `taps[N]` times. */
const tapEachSet = async (exerciseName: string, taps: readonly number[]): Promise<void> => {
  const setButtons = within(setGroup(exerciseName)).getAllByRole('button')
  await userEvent.setup({ delay: null }).pointer(
    taps.flatMap((tapCount, setIndex) =>
      Array.from({ length: tapCount }, () => ({
        keys: '[MouseLeft]',
        target: setButtons[setIndex] ?? document.body,
      }))
    )
  )
}

/** The exercise names the view lists, in order. */
const exerciseHeadings = (): readonly (string | null)[] =>
  screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)

/** The card of the named exercise. */
const exerciseCard = (exerciseName: string): HTMLElement => {
  const card = screen
    .getByRole('heading', { level: 3, name: accessibleNameOf(exerciseName) })
    .closest('li')
  if (card === null) throw new Error(`no card for ${exerciseName}`)
  return card
}

/** The set buttons' group of the named exercise. */
const setGroup = (exerciseName: string): HTMLElement =>
  screen.getByRole('group', { name: accessibleNameOf(`${exerciseName} sets`) })

/**
 * `text` as an accessible name: the browser collapses each run of whitespace
 * to one space and trims the ends, so a generated name like `!  !` is named
 * `! !`.
 */
const accessibleNameOf = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The submit action. */
const submitButton = (): HTMLElement => screen.getByRole('button', { name: 'Submit workout' })

/** The confirm dialog's "Finish workout", which submits a workout with sets not entered. */
const finishWorkoutButton = (): HTMLElement =>
  screen.getByRole('button', { name: 'Finish workout' })
