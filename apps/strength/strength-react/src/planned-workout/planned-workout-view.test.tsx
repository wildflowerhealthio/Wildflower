import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseConcept,
  ExerciseSetObservation,
  Load,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import {
  cleanUntimedSetsOf,
  made,
  startingLoadsAtFloorOf,
  SUBJECT,
  trainingPlanDefinitionArb,
  afterLoadChange,
  afterWorkout,
  plannedWorkoutOf,
  startedLifterRecord,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime, FastCheck as fc, Option } from 'effect'
import { type JSX, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { EnteredSet } from './entered-sets.ts'
import { plannedWorkoutKeyOf } from './planned-workout-key.ts'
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
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Workout A')
    expect(exerciseHeadings()).toEqual(['Squat', 'Bench Press', 'Barbell Row'])
    expect(exerciseCard('Barbell Row').textContent).toContain('65 lb · 5×5')
  })

  it('should show workout B once workout A is done', () => {
    const lifterRecord = afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: {} })

    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(lifterRecord) })}
      />
    )

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Workout B')
    expect(exerciseHeadings()).toEqual(['Squat', 'Overhead Press', 'Deadlift'])
    expect(exerciseCard('Deadlift').textContent).toContain('95 lb · 1×5')
  })

  it('should start every set not done, and submit nothing until a set is entered', () => {
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)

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

  it("should enter the reps asked for in one tap, and open a done set's choices on the next", async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    const setButton = screen.getByRole('button', { name: 'Squat set 2: not done' })

    await user.click(setButton)
    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: 5 of 5 reps')
    expect(setButton.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('group', { name: 'Squat set 2 reps' })).toBeNull()

    await user.click(setButton)
    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: 5 of 5 reps')
    expect(setButton.getAttribute('aria-expanded')).toBe('true')
    const choices = screen.getByRole('group', { name: 'Squat set 2 reps' })
    expect(setButton.getAttribute('aria-controls')).toBe(choices.id)
    expect(
      within(choices)
        .getAllByRole('button')
        .map((choice) => [choice.textContent, choice.getAttribute('aria-pressed')])
    ).toEqual([
      ['!Not clean', 'false'],
      ['Not done', null],
      ['0', 'false'],
      ['1', 'false'],
      ['2', 'false'],
      ['3', 'false'],
      ['4', 'false'],
      ['5', 'true'],
      ['More', null],
    ])

    await user.click(setButton)
    expect(setButton.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('group', { name: 'Squat set 2 reps' })).toBeNull()
  })

  it('should put a done set right in two taps: its button, then the reps or "Not done"', async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    const setButton = screen.getByRole('button', { name: 'Squat set 2: not done' })
    await user.click(setButton)

    await user.click(setButton)
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 2 reps' })).getByRole('button', {
        name: '3',
      })
    )

    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: 3 of 5 reps')
    expect(screen.queryByRole('group', { name: 'Squat set 2 reps' })).toBeNull()
    expect(document.activeElement).toBe(setButton)

    await user.click(setButton)
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 2 reps' })).getByRole('button', {
        name: 'Not done',
      })
    )

    expect(setButton.getAttribute('aria-label')).toBe('Squat set 2: not done')
    expect(setButton.getAttribute('aria-expanded')).toBeNull()
    expect(document.activeElement).toBe(setButton)
  })

  it('should add the next five counts on "More", from the keyboard too, and enter one of them', async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    await tapSets('Squat', 1)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' }))

    // Act: "More" pressed, then again after a tab through the counts it added
    screen.getByRole('button', { name: 'More: up to 10 reps' }).focus()
    await user.keyboard('{Enter}')
    expect(countsShown()).toEqual(countsUpTo(10))
    expect(document.activeElement?.textContent).toBe('6')
    await user.tab()
    await user.tab()
    expect(document.activeElement?.textContent).toBe('8')
    await user.click(screen.getByRole('button', { name: 'More: up to 15 reps' }))
    expect(countsShown()).toEqual(countsUpTo(15))
    expect(document.activeElement?.textContent).toBe('11')
    await user.click(screen.getByRole('button', { name: '12' }))

    // Assert
    const setButton = screen.getByRole('button', { name: 'Squat set 1: 12 reps, 5 asked for' })
    expect(setButton.textContent).toBe('12')
    expect(document.activeElement).toBe(setButton)
  })

  it("should open each set's row to its own reps, whatever another's was opened to", async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ entry: squatEntryOf([8, 5]) })} />)

    await user.click(screen.getByRole('button', { name: 'Squat set 1: 8 reps, 5 asked for' }))
    expect(countsShown()).toEqual(countsUpTo(8))
    expect(screen.getByRole('button', { pressed: true }).textContent).toBe('8')
    await user.click(screen.getByRole('button', { name: 'More: up to 13 reps' }))
    expect(countsShown()).toEqual(countsUpTo(13))

    await user.click(screen.getByRole('button', { name: 'Squat set 2: 5 of 5 reps' }))
    expect(countsShown()).toEqual(countsUpTo(5))
  })

  it('should add counts up to 99 and then offer no more, with focus still in the row', async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ entry: squatEntryOf([97]) })} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: 97 reps, 5 asked for' }))

    await user.click(screen.getByRole('button', { name: 'More: up to 99 reps' }))

    expect(countsShown()).toEqual(countsUpTo(99))
    expect(screen.queryByRole('button', { name: /^More/ })).toBeNull()
    expect(document.activeElement?.textContent).toBe('98')
  })

  it('should mark the next set to do: the first set not done of the first exercise with one', async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    expect(nextSetLabels()).toEqual(['Squat set 1: not done'])

    await tapSets('Squat', 5)
    expect(nextSetLabels()).toEqual(['Bench Press set 1: not done'])

    await user.click(screen.getByRole('button', { name: 'Squat set 3: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 3 reps' })).getByRole('button', {
        name: 'Not done',
      })
    )
    expect(nextSetLabels()).toEqual(['Squat set 3: not done'])
  })

  it('should submit in one tap, without asking, once every set is entered', async () => {
    // Arrange: the clock reads the first set's time, then the submit's.
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const now = vi
      .fn<() => DateTime.Utc>()
      .mockReturnValueOnce(firstSetAt)
      .mockReturnValueOnce(submittedAt)
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onSubmit, now })} />)
    await tapSets('Squat', 5)
    await chooseSetReps('Squat', 4, '3')
    await tapSets('Bench Press', 5)
    await tapSets('Barbell Row', 5)
    await chooseSetReps('Barbell Row', 5, '0')

    // Act
    await user.click(submitButton())

    // Assert: a set entered at fewer reps, or at 0, is entered all the same.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({
      setsByExerciseId: cleanUntimedSetsOf({
        squat: [5, 5, 5, 3, 5],
        'bench-press': [5, 5, 5, 5, 5],
        'barbell-row': [5, 5, 5, 5, 0],
      }),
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
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onSubmit, now })} />)
    await tapSets('Squat', 5)
    await chooseSetReps('Squat', 4, '3')
    await tapSets('Bench Press', 2)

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
      setsByExerciseId: cleanUntimedSetsOf({ squat: [5, 5, 5, 3, 5], 'bench-press': [5, 5] }),
      start: firstSetAt,
      end: submittedAt,
    })
  })

  it('should submit nothing and keep the sets entered when the lifter cancels, and count one set as "1 set"', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onSubmit })} />)
    await tapSets('Squat', 5)
    await tapSets('Bench Press', 5)
    await tapSets('Barbell Row', 4)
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

  it('should count a set made "Not done" from its reps row as not entered, and one chosen at 0 as entered', async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    await tapSets('Squat', 5)
    await tapSets('Bench Press', 5)
    await tapSets('Barbell Row', 5)
    await chooseSetReps('Squat', 2, 'Not done')
    await chooseSetReps('Bench Press', 3, '0')

    await user.click(submitButton())

    const dialog = screen.getByRole('dialog', { name: 'Finish Workout?' })
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      '1 set not entered. Finish the workout anyway?'
    )
  })

  it('should mark a done set not clean from its reps row, show it on the set, and submit it as a set that failed the lift', async () => {
    // Arrange: every set of workout A made in full
    const user = userEvent.setup()
    const plannedWorkout = plannedWorkoutOf(strongLifts)
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ plannedWorkout, onSubmit, now: () => submittedAt })}
      />
    )
    await tapSets('Squat', 5)
    await tapSets('Bench Press', 5)
    await tapSets('Barbell Row', 5)

    // Act
    await chooseSetReps('Squat', 3, 'Not clean')

    // Assert: the row stays open, the toggle pressed and still focused, and the set says it was not clean.
    expect(openChoicesLabels()).toEqual(['Squat set 3 reps'])
    const notClean = screen.getByRole('button', { name: 'Not clean' })
    expect(notClean.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(notClean)
    const thirdSet = screen.getByRole('button', { name: 'Squat set 3: 5 of 5 reps, not clean' })
    expect(setLabels('Squat').filter((label) => label?.endsWith('not clean'))).toHaveLength(1)

    // Act
    await user.click(thirdSet)
    await user.click(submitButton())

    // Assert: written as made in full but not clean, and the squat holds where it would have increased.
    const cleanSquat = { reps: 5, isClean: true, span: Option.none() }
    const workoutSubmission = onSubmit.mock.calls[0]?.[0]
    if (workoutSubmission === undefined) throw new Error('nothing submitted')
    expect(workoutSubmission.setsByExerciseId).toEqual({
      ...cleanUntimedSetsOf({ 'bench-press': [5, 5, 5, 5, 5], 'barbell-row': [5, 5, 5, 5, 5] }),
      squat: [cleanSquat, cleanSquat, { ...cleanSquat, isClean: false }, cleanSquat, cleanSquat],
    })
    const submitted = made(
      PlannedWorkout.submit({
        plannedWorkout,
        start: workoutSubmission.start,
        end: workoutSubmission.end,
        setsByExerciseId: workoutSubmission.setsByExerciseId,
        subject: SUBJECT,
        mintId: (idToMint) => JSON.stringify(idToMint),
      })
    )
    expect(submitted.exerciseRequestProgresses.map(({ decision }) => decision)).toEqual([
      'hold',
      'increment',
      'increment',
    ])
  })

  it('should write a set marked after a set not done as the set it is on the record: the written second', async () => {
    // Arrange: squat 5 / not done / 5 not clean / 5 / 5
    const plannedWorkout = plannedWorkoutOf(strongLifts)
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ plannedWorkout, onSubmit })} />)
    await tapSets('Squat', 5)
    await chooseSetReps('Squat', 2, 'Not done')
    await chooseSetReps('Squat', 3, 'Not clean')

    // Act
    await user.click(submitButton())
    await user.click(finishWorkoutButton())

    // Assert: four sets written, numbered as written, the second not clean.
    const workoutSubmission = onSubmit.mock.calls[0]?.[0]
    if (workoutSubmission === undefined) throw new Error('nothing submitted')
    const submitted = made(
      PlannedWorkout.submit({
        plannedWorkout,
        start: workoutSubmission.start,
        end: workoutSubmission.end,
        setsByExerciseId: workoutSubmission.setsByExerciseId,
        subject: SUBJECT,
        mintId: (idToMint) => JSON.stringify(idToMint),
      })
    )
    expect(submitted.exerciseSetObservations.map(ExerciseSetObservation.isClean)).toEqual([
      true,
      false,
      true,
      true,
    ])
  })

  it('should keep a set not clean while its reps change, clean it on "Not clean" again, and enter it clean after "Not done"', async () => {
    // Arrange
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onEntryChange })} />)
    await tapSets('Squat', 2)
    await chooseSetReps('Squat', 1, 'Not clean')

    // Act
    await chooseSetReps('Squat', 1, '4')

    // Assert
    expect(setLabels('Squat').slice(0, 2)).toEqual([
      'Squat set 1: 4 of 5 reps, not clean',
      'Squat set 2: 5 of 5 reps',
    ])
    expect(onEntryChange.mock.lastCall).toEqual([
      {
        enteredSetsByExerciseRequestId: {
          'sr-squat': [
            Option.some({ reps: 4, isClean: false }),
            done(5),
            notDone,
            notDone,
            notDone,
          ],
        },
        start: Option.some(firstSetAt),
      },
    ])

    // Act
    await chooseSetReps('Squat', 1, 'Not clean')

    // Assert
    expect(setLabels('Squat')[0]).toBe('Squat set 1: 4 of 5 reps')

    // Act: marked again, then not done, then entered with a tap
    await chooseSetReps('Squat', 1, 'Not clean')
    await chooseSetReps('Squat', 1, 'Not done')
    await tapSets('Squat', 1)

    // Assert
    expect(setLabels('Squat')[0]).toBe('Squat set 1: 5 of 5 reps')
  })

  it('should show the weight for each side, and the warm-up closed until opened, neither counted as a set', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(squatAt(135)), onSubmit })}
      />
    )
    expect(exerciseCard('Squat').textContent).toContain('135 lb · 5×545 a side')
    expect(warmUp('Squat')).toHaveProperty('open', false)

    // Act
    await user.click(screen.getByLabelText('Squat warm-up'))

    // Assert: read, with nothing to tap and nothing entered.
    expect(warmUp('Squat')).toHaveProperty('open', true)
    expect(warmUpLines('Squat')).toEqual([
      '45 lb × 5 empty bar',
      '45 lb × 5 empty bar',
      '80 lb × 5 17.5 a side',
      '95 lb × 3 25 a side',
      '115 lb × 2 35 a side',
    ])
    expect(within(warmUp('Squat')).queryAllByRole('button')).toEqual([])
    expect(submitButton()).toHaveProperty('disabled', true)

    // Act: only the work sets are asked about.
    await tapSets('Squat', 5)
    await user.click(submitButton())
    expect(
      within(screen.getByRole('dialog', { name: 'Finish Workout?' })).getByRole('paragraph')
        .textContent
    ).toBe('10 sets not entered. Finish the workout anyway?')
    await user.click(screen.getByRole('button', { name: 'Finish workout' }))

    // Assert: only the work sets are handed back.
    expect(onSubmit.mock.calls.map(([{ setsByExerciseId }]) => setsByExerciseId)).toEqual([
      cleanUntimedSetsOf({ squat: [5, 5, 5, 5, 5] }),
    ])
  })

  it('should offer no warm-up near the bar or for the deadlift', () => {
    const lifterRecord = afterWorkout({ lifterRecord: squatAt(135), setRepsByExerciseId: {} })

    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(lifterRecord) })}
      />
    )

    expect(screen.queryAllByLabelText(/ warm-up$/).map((summary) => summary.ariaLabel)).toEqual([
      'Squat warm-up',
    ])
    expect(exerciseCard('Overhead Press').textContent).toContain('45 lb · 5×5empty bar')
    expect(exerciseCard('Deadlift').textContent).toContain('95 lb · 1×525 a side')
  })

  it('should follow a changed weight with the weight a side and an open warm-up', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps({ plannedWorkout: plannedWorkoutOf(squatAt(135)) })
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await user.click(screen.getByLabelText('Squat warm-up'))

    rerender(<EnteredWorkoutView {...props} plannedWorkout={plannedWorkoutOf(squatAt(65))} />)

    expect(exerciseCard('Squat').textContent).toContain('65 lb · 5×510 a side')
    expect(warmUp('Squat')).toHaveProperty('open', true)
    expect(warmUpLines('Squat')).toEqual([
      '45 lb × 5 empty bar',
      '45 lb × 5 empty bar',
      '50 lb × 5 2.5 a side',
      '55 lb × 3 5 a side',
      '60 lb × 2 7.5 a side',
    ])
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
      <EnteredWorkoutView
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
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(<EnteredWorkoutView {...props} pending />)

    const buttons = screen.getAllByRole('button')
    // Each exercise's set buttons and its "Change weight", and the submit action.
    expect(buttons.length).toBe(5 + 5 + 5 + 3 + 1)
    for (const button of buttons) expect(button).toHaveProperty('disabled', true)
  })

  it('should disable every set button but keep the submit action while the sets are fixed', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(<EnteredWorkoutView {...props} setsFixed />)

    const setButtons = ['Squat', 'Bench Press', 'Barbell Row'].flatMap((exerciseName) =>
      within(setGroup(exerciseName)).getAllByRole('button')
    )
    expect(setButtons.length).toBe(5 + 5 + 5)
    for (const setButton of setButtons) expect(setButton).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty('disabled', false)
    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()
    // The sets a retry writes are at the loads shown, so no load changes either.
    for (const exerciseName of ['Squat', 'Bench Press', 'Barbell Row'])
      expect(screen.getByRole('button', { name: `Change ${exerciseName} weight` })).toHaveProperty(
        'disabled',
        true
      )
  })

  it('should open no reps row and submit nothing while sets are fixed and a change of weight is unwritten', async () => {
    // Today never passes both at once (fixed sets disable "Change weight", an
    // unwritten change "Submit workout"), but each prop's rule holds beside the other.
    const user = userEvent.setup()
    const plannedWorkout = plannedWorkoutOf(strongLifts)
    const [squat] = plannedWorkout.plannedWorkoutExercises
    if (squat === undefined) throw new Error('no squat planned')
    const props = plannedWorkoutProps({ plannedWorkout })
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await tapSets('Bench Press', 1)

    rerender(
      <EnteredWorkoutView
        {...props}
        setsFixed
        unwrittenLoadChange={Option.some({
          plannedWorkoutExercise: squat,
          load: made(Load.make({ value: 60, unit: '[lb_av]' })),
        })}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Bench Press set 1: 5 of 5 reps' }))

    expect(openChoicesLabels()).toEqual([])
    expect(submitButton()).toHaveProperty('disabled', true)
  })

  it('should submit fixed sets again without asking about the sets not entered', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const props = plannedWorkoutProps({ onSubmit })
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))
    rerender(<EnteredWorkoutView {...props} setsFixed />)

    await user.click(screen.getByRole('button', { name: 'Submit workout' }))

    expect(onSubmit).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it("should close a set's reps choices once the sets are fixed", async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    const setButton = screen.getByRole('button', { name: 'Squat set 1: not done' })
    await user.click(setButton)
    await user.click(setButton)
    expect(screen.getByRole('group', { name: 'Squat set 1 reps' })).toBeDefined()

    rerender(<EnteredWorkoutView {...props} setsFixed />)

    expect(screen.queryByRole('group', { name: 'Squat set 1 reps' })).toBeNull()
    expect(setButton.getAttribute('aria-expanded')).toBe('false')
  })

  it("should keep one set's reps choices open at a time across the workout", async () => {
    const user = userEvent.setup()
    render(<EnteredWorkoutView {...plannedWorkoutProps()} />)
    await tapSets('Squat', 2)
    await tapSets('Bench Press', 1)

    await user.click(screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' }))
    await user.click(screen.getByRole('button', { name: 'Bench Press set 1: 5 of 5 reps' }))
    expect(openChoicesLabels()).toEqual(['Bench Press set 1 reps'])

    await user.click(screen.getByRole('button', { name: 'Squat set 2: 5 of 5 reps' }))
    expect(openChoicesLabels()).toEqual(['Squat set 2 reps'])

    await user.click(screen.getByRole('button', { name: 'Barbell Row set 1: not done' }))
    expect(openChoicesLabels()).toEqual([])
  })

  it('should show why a workout was refused between the last exercise and "Submit workout"', () => {
    render(<EnteredWorkoutView {...plannedWorkoutProps({ submitError: 'The server refused' })} />)

    const refusal = screen.getByRole('alert')
    expect(refusal.textContent).toContain('The server refused')
    expect(refusal.nextElementSibling).toBe(screen.getByRole('button', { name: 'Submit workout' }))
  })

  it('should show why a change of weight failed above the exercises', () => {
    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ loadChangeError: 'The server is unreachable' })}
      />
    )

    const failure = screen.getByRole('alert')
    expect(failure.textContent).toContain('The server is unreachable')
    expect(failure.nextElementSibling?.tagName).toBe('OL')
  })

  it('should start over with nothing entered once another workout is planned', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    rerender(
      <EnteredWorkoutView
        {...props}
        plannedWorkout={plannedWorkoutOf(
          afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: [5] } })
        )}
      />
    )

    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
  })

  it('should carry on from the entry it is passed, hand back each change, and submit from its start', async () => {
    const user = userEvent.setup()
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    const enteredBefore: WorkoutEntry = {
      enteredSetsByExerciseRequestId: {
        'sr-squat': [done(5), done(4), notDone, notDone, notDone],
      },
      start: Option.some(resumedStart),
    }
    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({
          entry: Option.some(enteredBefore),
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
          enteredSetsByExerciseRequestId: {
            'sr-squat': [done(5), done(4), done(5), notDone, notDone],
          },
          start: Option.some(resumedStart),
        },
      ],
    ])
    expect(onSubmit.mock.calls).toEqual([
      [
        {
          setsByExerciseId: cleanUntimedSetsOf({ squat: [5, 4, 5] }),
          start: resumedStart,
          end: submittedAt,
        },
      ],
    ])
  })

  it('should enter nothing the caller does not pass back, and leave open what is open on the form', async () => {
    const user = userEvent.setup()
    const props = plannedWorkoutProps({ entry: squatEntryOf([5]) })
    const { rerender } = render(<PlannedWorkoutView {...props} />)
    await user.click(screen.getByRole('button', { name: 'Squat set 2: not done' }))
    expect(setLabels('Squat')[1]).toBe('Squat set 2: not done')
    await user.click(screen.getByRole('button', { name: 'Change Bench Press weight' }))
    await user.click(screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' }))

    // Another entry passed
    rerender(<PlannedWorkoutView {...props} entry={squatEntryOf([5, 4])} />)

    expect(setLabels('Squat')[1]).toBe('Squat set 2: 4 of 5 reps')
    expect(openChoicesLabels()).toEqual(['Squat set 1 reps'])
    expect(loadEditor('Bench Press')).toBeDefined()
  })

  it('should hand back a count chosen from the reps row as an entry change, like a tap', async () => {
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onEntryChange })} />)
    await tapSets('Squat', 2)

    await chooseSetReps('Squat', 2, '3')

    expect(onEntryChange.mock.calls).toHaveLength(3)
    expect(onEntryChange.mock.lastCall).toEqual([
      {
        enteredSetsByExerciseRequestId: {
          'sr-squat': [done(5), done(3), notDone, notDone, notDone],
        },
        start: Option.some(firstSetAt),
      },
    ])
  })

  it('should start the workout again once its last set entered is made "Not done" from its reps row', async () => {
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    let clock = resumedStart
    render(
      <EnteredWorkoutView {...plannedWorkoutProps({ onEntryChange, onSubmit, now: () => clock })} />
    )

    // A set entered, then made not done again from its row
    await tapSets('Squat', 1)
    await chooseSetReps('Squat', 1, 'Not done')
    expect(onEntryChange.mock.lastCall).toEqual([
      {
        enteredSetsByExerciseRequestId: { 'sr-squat': Arr.replicate(Option.none(), 5) },
        start: Option.none(),
      },
    ])
    clock = firstSetAt
    await tapSets('Squat', 1)
    clock = submittedAt
    const user = userEvent.setup()
    await user.click(submitButton())
    await user.click(finishWorkoutButton())

    expect(onSubmit.mock.calls).toEqual([
      [
        {
          setsByExerciseId: cleanUntimedSetsOf({ squat: [5] }),
          start: firstSetAt,
          end: submittedAt,
        },
      ],
    ])
  })

  it('should open "Change weight" on the load the lift has and hand back the load saved', async () => {
    const user = userEvent.setup()
    const onChangeLoad = vi.fn<PlannedWorkoutViewProps['onChangeLoad']>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onChangeLoad })} />)

    await user.click(screen.getByRole('button', { name: 'Change Barbell Row weight' }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Barbell Row weight (lb)' })
    expect([field.value, field.inputMode]).toEqual(['65', 'decimal'])
    await user.clear(field)
    await user.type(field, '72.5')
    await user.click(within(loadEditor('Barbell Row')).getByRole('button', { name: 'Save' }))

    expect(
      onChangeLoad.mock.calls.map(([plannedWorkoutExercise, load]) => [
        nameOf(plannedWorkoutExercise),
        Load.valueOf(load),
        Load.unitOf(load),
      ])
    ).toEqual([['Barbell Row', 72.5, '[lb_av]']])
  })

  it('should say a refused weight in plain words above the buttons, and save nothing', async () => {
    const user = userEvent.setup()
    const onChangeLoad = vi.fn<PlannedWorkoutViewProps['onChangeLoad']>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onChangeLoad })} />)
    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))
    const field = screen.getByRole('textbox', { name: 'Squat weight (lb)' })
    const saveButton = within(loadEditor('Squat')).getByRole('button', { name: 'Save' })

    await user.clear(field)
    await user.type(field, '40')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(saveButton)

    const refusal = screen.getByRole('alert')
    expect(refusal.textContent).toBe('Enter a weight of at least 45 lb.')
    expect(refusal.compareDocumentPosition(saveButton) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0
    )
    await user.clear(field)
    expect(screen.getByRole('alert').textContent).toBe('Enter a number')
    await user.click(saveButton)
    expect(onChangeLoad).not.toHaveBeenCalled()
  })

  it('should close the editor with nothing saved on "Cancel", and on "Save" of the load the lift has', async () => {
    const user = userEvent.setup()
    const onChangeLoad = vi.fn<PlannedWorkoutViewProps['onChangeLoad']>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onChangeLoad })} />)

    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))
    await user.click(within(loadEditor('Squat')).getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))
    await user.click(within(loadEditor('Squat')).getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('button', { name: 'Change Squat weight' })).toBeDefined()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change Squat weight' }))
    expect(onChangeLoad).not.toHaveBeenCalled()
  })

  it('should save the weight on Enter in its field, not submit the workout', async () => {
    const user = userEvent.setup()
    const onChangeLoad = vi.fn<PlannedWorkoutViewProps['onChangeLoad']>()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    render(<EnteredWorkoutView {...plannedWorkoutProps({ onChangeLoad, onSubmit })} />)
    await user.click(screen.getByRole('button', { name: 'Bench Press set 1: not done' }))
    expect(submitButton()).toHaveProperty('disabled', false)
    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))

    await user.clear(screen.getByRole('textbox', { name: 'Squat weight (lb)' }))
    await user.type(screen.getByRole('textbox', { name: 'Squat weight (lb)' }), '60{Enter}')

    expect(onChangeLoad.mock.calls.map(([, load]) => Load.valueOf(load))).toEqual([60])
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('should keep every set entered until the change is written, then clear only the changed lift’s', async () => {
    // Arrange: sets entered for two lifts, and the squat's weight saved as 60 lb.
    const user = userEvent.setup()
    const props = plannedWorkoutProps()
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await tapSets('Squat', 2)
    await tapSets('Bench Press', 3)
    await chooseSetReps('Bench Press', 2, '4')
    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))
    expect(loadEditor('Squat').textContent).toContain(
      'The sets entered for Squat were at 45 lb, so saving another weight clears them.'
    )
    await user.clear(screen.getByRole('textbox', { name: 'Squat weight (lb)' }))
    await user.type(screen.getByRole('textbox', { name: 'Squat weight (lb)' }), '60')
    await user.click(within(loadEditor('Squat')).getByRole('button', { name: 'Save' }))

    // Assert: while the change is unwritten the same workout is shown, nothing cleared.
    rerender(<EnteredWorkoutView {...props} pending />)
    rerender(<EnteredWorkoutView {...props} />)
    expect(setLabels('Squat').slice(0, 2)).toEqual([
      'Squat set 1: 5 of 5 reps',
      'Squat set 2: 5 of 5 reps',
    ])

    // Act: the change is written, and the workout is planned again from the record.
    rerender(
      <EnteredWorkoutView
        {...props}
        plannedWorkout={plannedWorkoutOf(
          afterLoadChange({ lifterRecord: strongLifts, exerciseId: 'squat', value: 60 })
        )}
      />
    )

    // Assert
    expect(exerciseCard('Squat').textContent).toContain('60 lb · 5×5')
    expect(screen.getByRole('button', { name: 'Change Squat weight' })).toBeDefined()
    expect(setLabels('Squat')).toEqual([1, 2, 3, 4, 5].map((set) => `Squat set ${set}: not done`))
    expect(setLabels('Bench Press')).toEqual([
      'Bench Press set 1: 5 of 5 reps',
      'Bench Press set 2: 4 of 5 reps',
      'Bench Press set 3: 5 of 5 reps',
      'Bench Press set 4: not done',
      'Bench Press set 5: not done',
    ])
  })

  it('should show only the sets of the requests the workout works at, and hand back no others', async () => {
    // Arrange: an entry from before the squat's weight was changed, resumed on the workout after it.
    const user = userEvent.setup()
    const onEntryChange = vi.fn<(workoutEntry: WorkoutEntry) => void>()
    const enteredBefore: WorkoutEntry = {
      enteredSetsByExerciseRequestId: {
        'sr-squat': [done(5), done(5), notDone, notDone, notDone],
        'sr-bench-press': [done(5), notDone, notDone, notDone, notDone],
      },
      start: Option.some(resumedStart),
    }
    render(
      <EnteredWorkoutView
        {...plannedWorkoutProps({
          plannedWorkout: plannedWorkoutOf(
            afterLoadChange({ lifterRecord: strongLifts, exerciseId: 'squat', value: 60 })
          ),
          entry: Option.some(enteredBefore),
          onEntryChange,
        })}
      />
    )

    // Assert: the squat, now at another request, has none; the bench press keeps its set.
    expect(setLabels('Squat')).toEqual([1, 2, 3, 4, 5].map((set) => `Squat set ${set}: not done`))
    expect(setLabels('Bench Press')[0]).toBe('Bench Press set 1: 5 of 5 reps')

    // Act
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    // Assert: the squat's sets at its old request are not handed back.
    expect(onEntryChange.mock.calls).toEqual([
      [
        {
          enteredSetsByExerciseRequestId: {
            'sr-changed-squat': [done(5), notDone, notDone, notDone, notDone],
            'sr-bench-press': [done(5), notDone, notDone, notDone, notDone],
          },
          start: Option.some(resumedStart),
        },
      ],
    ])
  })

  it('should start the workout again once a changed lift held the only sets entered', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn<(workoutSubmission: WorkoutSubmission) => void>()
    let clock = resumedStart
    const props = plannedWorkoutProps({ onSubmit, now: () => clock })
    const { rerender } = render(<EnteredWorkoutView {...props} />)
    await tapSets('Squat', 1)

    // The squat's weight is changed and written: its set goes, and with it the start.
    rerender(
      <EnteredWorkoutView
        {...props}
        plannedWorkout={plannedWorkoutOf(
          afterLoadChange({ lifterRecord: strongLifts, exerciseId: 'squat', value: 60 })
        )}
      />
    )
    expect(submitButton()).toHaveProperty('disabled', true)
    clock = firstSetAt
    await tapSets('Bench Press', 5)
    clock = submittedAt
    await user.click(submitButton())
    await user.click(finishWorkoutButton())

    expect(onSubmit.mock.calls).toEqual([
      [
        {
          setsByExerciseId: cleanUntimedSetsOf({ 'bench-press': [5, 5, 5, 5, 5] }),
          start: firstSetAt,
          end: submittedAt,
        },
      ],
    ])
  })

  it('should hold a change whose write got no answer open on its load, offering only to save it again', async () => {
    const user = userEvent.setup()
    const onChangeLoad = vi.fn<PlannedWorkoutViewProps['onChangeLoad']>()
    const plannedWorkout = plannedWorkoutOf(strongLifts)
    const [squat] = plannedWorkout.plannedWorkoutExercises
    if (squat === undefined) throw new Error('no squat planned')
    const { rerender } = render(
      <EnteredWorkoutView {...plannedWorkoutProps({ plannedWorkout, onChangeLoad })} />
    )
    await user.click(screen.getByRole('button', { name: 'Bench Press set 1: not done' }))

    rerender(
      <EnteredWorkoutView
        {...plannedWorkoutProps({ plannedWorkout, onChangeLoad })}
        unwrittenLoadChange={Option.some({
          plannedWorkoutExercise: squat,
          load: made(Load.make({ value: 60, unit: '[lb_av]' })),
        })}
      />
    )

    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Squat weight (lb)' })
    expect([field.value, field.disabled]).toEqual(['60', true])
    expect(loadEditor('Squat').textContent).toContain(
      'This change may already be saved, so it can’t be edited or cancelled.'
    )
    expect(within(loadEditor('Squat')).getByRole('button', { name: 'Cancel' })).toHaveProperty(
      'disabled',
      true
    )
    expect(screen.getByRole('button', { name: 'Change Bench Press weight' })).toHaveProperty(
      'disabled',
      true
    )
    expect(submitButton()).toHaveProperty('disabled', true)
    await user.click(within(loadEditor('Squat')).getByRole('button', { name: 'Save' }))
    expect(
      onChangeLoad.mock.calls.map(([planned, load]) => [nameOf(planned), Load.valueOf(load)])
    ).toEqual([['Squat', 60]])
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
        render(<EnteredWorkoutView {...plannedWorkoutProps({ plannedWorkout, onSubmit })} />)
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
              plannedWorkout,
              start: workoutSubmission.start,
              end: workoutSubmission.end,
              setsByExerciseId: workoutSubmission.setsByExerciseId,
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

/**
 * `PlannedWorkoutView` under a caller that holds what is entered, starting
 * from the `entry` it is passed, and holds nothing once another workout is planned.
 */
const EnteredWorkoutView = (props: PlannedWorkoutViewProps): JSX.Element => (
  <EntryHolder key={plannedWorkoutKeyOf(props.plannedWorkout)} {...props} />
)

const EntryHolder = (props: PlannedWorkoutViewProps): JSX.Element => {
  const [entry, setEntry] = useState(props.entry)
  return (
    <PlannedWorkoutView
      {...props}
      entry={entry}
      onEntryChange={(workoutEntry) => {
        setEntry(Option.some(workoutEntry))
        props.onEntryChange(workoutEntry)
      }}
    />
  )
}

/** PlannedWorkoutView props for StrongLifts' first workout, the clock at `firstSetAt`, with overrides. */
const plannedWorkoutProps = (
  overrides: Partial<PlannedWorkoutViewProps> = {}
): PlannedWorkoutViewProps => ({
  plannedWorkout: plannedWorkoutOf(strongLifts),
  entry: Option.none(),
  onEntryChange: () => undefined,
  now: () => firstSetAt,
  onSubmit: () => undefined,
  onChangeLoad: () => undefined,
  ...overrides,
})

/** A set entered at `reps`, clean, as an entry holds it. */
const cleanSetOf = (reps: number): EnteredSet => ({ reps, isClean: true })

/** A set done at `reps`, clean, as an entry holds it. */
const done = (reps: number): Option.Option<EnteredSet> => Option.some(cleanSetOf(reps))

/** A set not done, as an entry holds it. */
const notDone: Option.Option<EnteredSet> = Option.none()

/** Squat sets entered earlier at `setReps`, every one clean, the rest of the five not done, to resume. */
const squatEntryOf = (setReps: readonly number[]): Option.Option<WorkoutEntry> =>
  Option.some({
    enteredSetsByExerciseRequestId: {
      'sr-squat': Arr.makeBy(5, (setIndex) => Option.map(Arr.get(setReps, setIndex), cleanSetOf)),
    },
    start: Option.some(resumedStart),
  })

/** The counts the open reps row shows, in order. */
const countsShown = (): readonly (string | null)[] =>
  within(screen.getByRole('group', { name: / reps$/ }))
    .getAllByRole('button', { name: /^\d+$/ })
    .map((count) => count.textContent)

/** Every count from 0 to `lastCount`, as the reps row reads. */
const countsUpTo = (lastCount: number): readonly string[] => Arr.range(0, lastCount).map(String)

/** A planned exercise's name. */
const nameOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): string =>
  ExerciseConcept.nameOf(
    TrainingPlanDefinition.Exercise.exerciseConceptOf(
      plannedWorkoutExercise.trainingPlanDefinitionExercise
    )
  )

/** Taps the named exercise's first `sets` sets once each, in order: each done at the reps asked for. */
const tapSets = async (exerciseName: string, sets: number): Promise<void> => {
  await userEvent.setup({ delay: null }).pointer(
    within(setGroup(exerciseName))
      .getAllByRole('button')
      .slice(0, sets)
      .map((target) => ({ keys: '[MouseLeft]', target }))
  )
}

/**
 * Put a done set right: tap the named exercise's set `setNumber` (counting
 * from 1) to open its reps row, unless it is open already, then choose
 * `choice` — a count, "Not clean" or "Not done".
 */
const chooseSetReps = async (
  exerciseName: string,
  setNumber: number,
  choice: string
): Promise<void> => {
  const user = userEvent.setup({ delay: null })
  if (screen.queryByRole('group', { name: `${exerciseName} set ${setNumber} reps` }) === null)
    await user.click(
      screen.getByRole('button', { name: new RegExp(`^${exerciseName} set ${setNumber}: \\d+ of`) })
    )
  await user.click(
    within(screen.getByRole('group', { name: `${exerciseName} set ${setNumber} reps` })).getByRole(
      'button',
      { name: choice }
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

/** StrongLifts' first workout with the squat's weight changed to `value` lb. */
const squatAt = (value: number): typeof strongLifts =>
  afterLoadChange({ lifterRecord: strongLifts, exerciseId: 'squat', value })

/** The named exercise's warm-up disclosure. */
const warmUp = (exerciseName: string): HTMLElement => {
  const disclosure = screen.getByLabelText(`${exerciseName} warm-up`).closest('details')
  if (disclosure === null) throw new Error(`no warm-up for ${exerciseName}`)
  return disclosure
}

/** The named exercise's warm-up sets as read, lightest first. */
const warmUpLines = (exerciseName: string): readonly (string | null)[] =>
  Array.from(warmUp(exerciseName).querySelectorAll('li'), (set) => set.textContent)

/** The set buttons' group of the named exercise. */
const setGroup = (exerciseName: string): HTMLElement =>
  screen.getByRole('group', { name: accessibleNameOf(`${exerciseName} sets`) })

/**
 * `text` as an accessible name: the browser collapses each run of whitespace
 * to one space and trims the ends, so a generated name like `!  !` is named
 * `! !`.
 */
const accessibleNameOf = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The labels of the set buttons marked as the next set to do. */
const nextSetLabels = (): readonly (string | null)[] =>
  screen
    .getAllByRole('button', { current: 'step' })
    .map((setButton) => setButton.getAttribute('aria-label'))

/** The labels of the reps choices showing, in page order. */
const openChoicesLabels = (): readonly (string | null)[] =>
  screen
    .queryAllByRole('group', { name: / reps$/ })
    .map((choices) => choices.getAttribute('aria-label'))

/** The open "Change weight" editor of the named exercise. */
const loadEditor = (exerciseName: string): HTMLElement =>
  screen.getByRole('group', { name: `Change ${exerciseName} weight` })

/** The labels of the named exercise's set buttons, in set order. */
const setLabels = (exerciseName: string): readonly (string | null)[] =>
  within(setGroup(exerciseName))
    .getAllByRole('button')
    .map((setButton) => setButton.getAttribute('aria-label'))

/** The submit action. */
const submitButton = (): HTMLElement => screen.getByRole('button', { name: 'Submit workout' })

/** The confirm dialog's "Finish workout", which submits a workout with sets not entered. */
const finishWorkoutButton = (): HTMLElement =>
  screen.getByRole('button', { name: 'Finish workout' })
