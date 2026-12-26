import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  ExerciseConcept,
  StrongLifts5x5,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { made, someOrFail } from '@wildflowerhealthio/strength-core/test-helpers'
import { afterEach, describe, expect, it, type Mock, vi } from 'vite-plus/test'

import { TrainingPlanDefinitionEditor } from './training-plan-definition-editor.tsx'

afterEach(() => {
  cleanup()
})

describe('TrainingPlanDefinitionEditor', () => {
  it('should save the StrongLifts seed exactly as the template makes it', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor current={null} newPlanDefinitionId="plan-1" onSave={onSave} />
    )

    // Act
    await user.click(screen.getByRole('button', { name: 'Start from StrongLifts 5×5' }))
    await user.click(saveButton())

    // Assert
    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave.mock.calls[0]?.[0]).toStrictEqual(strongLifts)
  })

  it('should offer the StrongLifts seed only for a new training plan definition', () => {
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={() => undefined}
      />
    )

    expect(screen.queryByRole('button', { name: 'Start from StrongLifts 5×5' })).toBeNull()
  })

  it('should refuse an empty form and show each problem under its field', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor current={null} newPlanDefinitionId="plan-1" onSave={onSave} />
    )

    await user.click(saveButton())

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe(
      '2 problems to fix — see the highlighted fields.'
    )
    expect(screen.getByText('Add at least one exercise to this day')).toBeDefined()
  })

  it('should hold back a rule out of range, under its field, until it is corrected', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={onSave}
      />
    )
    const benchDeload = within(exerciseGroup('Day 1', 2)).getByLabelText('Deload fraction')

    // Act: save a fraction of 1, then correct it and save again.
    await user.clear(benchDeload)
    await user.type(benchDeload, '1')
    await user.click(saveButton())
    const problemShown = within(exerciseGroup('Day 1', 2)).queryByText(
      'Expected a number less than 1, actual 1'
    )
    await user.clear(benchDeload)
    await user.type(benchDeload, '0.2')
    await user.click(saveButton())

    // Assert
    expect(problemShown).not.toBeNull()
    expect(onSave).toHaveBeenCalledOnce()
    const benchPress = someOrFail(
      TrainingPlanDefinition.exerciseOf({
        trainingPlanDefinition: savedBy(onSave),
        exerciseId: 'bench-press',
      })
    )
    expect(
      TrainingPlanDefinition.ProgressionRule.deloadFractionOf(
        TrainingPlanDefinition.Exercise.progressionRuleOf(benchPress)
      )
    ).toBe(0.2)
  })

  it('should make a new exercise in kilograms, its id slugged from its name', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor current={null} newPlanDefinitionId="plan-2" onSave={onSave} />
    )

    // Act
    await user.type(screen.getByLabelText('Title'), 'Press day')
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))
    const row = exerciseGroup('Day 1', 1)
    await user.type(within(row).getByLabelText('Name'), 'Incline Bench Press')
    await user.selectOptions(within(row).getByLabelText('Unit'), 'kg')
    await user.clear(within(row).getByLabelText('Minimum load (kg)'))
    await user.type(within(row).getByLabelText('Minimum load (kg)'), '20')
    await user.click(saveButton())

    // Assert
    const saved = savedBy(onSave)
    expect(saved.title).toBe('Press day')
    expect(TrainingPlanDefinition.exercisesOf(saved).map(describeExercise)).toEqual([
      {
        exerciseId: 'incline-bench-press',
        name: 'Incline Bench Press',
        setsByReps: '5×5',
        unit: 'kg',
        minimumLoad: 20,
      },
    ])
  })

  it('should define a new exercise alike on both days it is added to, whichever day it is changed on', async () => {
    // Arrange — curls added to day A, three sets of them
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={onSave}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))
    const curlOnDayA = exerciseGroup('Day 1', 4)
    await user.type(within(curlOnDayA).getByLabelText('Name'), 'Curl')
    await replaceText(user, within(curlOnDayA).getByLabelText('Sets'), '3')

    // Act — and to day B, where the reps are changed
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    const curlOnDayB = exerciseGroup('Day 2', 4)
    await user.type(within(curlOnDayB).getByLabelText('Name'), 'curl')
    await replaceText(user, within(curlOnDayB).getByLabelText('Reps'), '10')
    await user.click(saveButton())

    // Assert
    expect(
      TrainingPlanDefinition.daysOf(savedBy(onSave)).map((day) =>
        TrainingPlanDefinition.Day.exercisesOf(day).slice(3).map(describeExercise)
      )
    ).toEqual([
      [expect.objectContaining({ exerciseId: 'curl', name: 'Curl', setsByReps: '3×10' })],
      [expect.objectContaining({ exerciseId: 'curl', name: 'Curl', setsByReps: '3×10' })],
    ])
  })

  it('should save a new row named like an exercise with its definition when Enter is pressed in its name', async () => {
    const { user, onSave } = renderStrongLiftsEditor()
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))

    // The deadlift is on day B alone, 1×5.
    await user.type(within(exerciseGroup('Day 1', 4)).getByLabelText('Name'), 'Deadlift{Enter}')

    expect(
      TrainingPlanDefinition.daysOf(savedBy(onSave)).map((day) =>
        TrainingPlanDefinition.Day.exercisesOf(day).map(TrainingPlanDefinition.Exercise.setsOf)
      )
    ).toEqual([
      [5, 5, 5, 1],
      [5, 5, 1],
    ])
  })

  it('should keep the problem on the page when Enter in the name of a row defined otherwise is refused', async () => {
    const { user, onSave } = renderStrongLiftsEditor()
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))
    const newRow = exerciseGroup('Day 1', 4)
    await replaceText(user, within(newRow).getByLabelText('Sets'), '3')

    await user.type(within(newRow).getByLabelText('Name'), 'Deadlift{Enter}')

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('1 problem to fix')
    expect(document.activeElement?.textContent).toBe(
      'expected "deadlift" defined as on the first day that runs it'
    )
  })

  it.each([
    { retypedOn: 'the first day', retypedDay: 'Day 1' },
    { retypedOn: 'the later day', retypedDay: 'Day 2' },
  ])(
    'should name a new exercise on both days as last typed on $retypedOn',
    async ({ retypedDay }) => {
      // Arrange — curls on both days, as "Add exercise" defines them
      const { user, onSave } = renderStrongLiftsEditor()
      for (const day of ['A', 'B']) {
        // oxlint-disable-next-line no-await-in-loop -- one day after the other
        await user.click(screen.getByRole('button', { name: `Add exercise to day ${day}` }))
        // oxlint-disable-next-line no-await-in-loop -- one day after the other
        await user.type(
          within(exerciseGroup(day === 'A' ? 'Day 1' : 'Day 2', 4)).getByLabelText('Name'),
          'curl'
        )
        // oxlint-disable-next-line no-await-in-loop -- one day after the other
        await user.tab()
      }

      // Act
      await replaceText(user, within(exerciseGroup(retypedDay, 4)).getByLabelText('Name'), 'Curl')
      await user.tab()

      // Assert
      for (const day of ['Day 1', 'Day 2'])
        expect(within(exerciseGroup(day, 4)).getByLabelText('Name')).toHaveProperty('value', 'Curl')
      await user.click(saveButton())
      expect(onSave).toHaveBeenCalledOnce()
    }
  )

  it('should leave a row as it is when a field of it is only passed through, though another is named like it', async () => {
    // Arrange — curls on day A as "Add exercise" defines them, and on day B at three sets, then named
    const { user, onSave } = renderStrongLiftsEditor()
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))
    const curlOnDayA = exerciseGroup('Day 1', 4)
    await user.type(within(curlOnDayA).getByLabelText('Name'), 'Curl')
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    const curlOnDayB = exerciseGroup('Day 2', 4)
    await replaceText(user, within(curlOnDayB).getByLabelText('Sets'), '3')
    await user.type(within(curlOnDayB).getByLabelText('Name'), 'Curl')

    // Act
    await user.click(within(curlOnDayA).getByLabelText('Reps'))
    await user.tab()
    await user.click(saveButton())

    // Assert — each as entered, and the save says the two differ
    expect(within(curlOnDayA).getByLabelText('Sets')).toHaveProperty('value', '5')
    expect(within(curlOnDayB).getByLabelText('Sets')).toHaveProperty('value', '3')
    expect(onSave).not.toHaveBeenCalled()
    expect(curlOnDayB.textContent).toContain('expected "curl" defined as on the first day')
  })

  it('should leave two new rows apart when neither name makes an exercise id', async () => {
    // Arrange — names with no letter an id is made of, the first at three sets
    const { user } = renderStrongLiftsEditor()
    await user.click(screen.getByRole('button', { name: 'Add exercise to day A' }))
    const rowOnDayA = exerciseGroup('Day 1', 4)
    await user.type(within(rowOnDayA).getByLabelText('Name'), '深蹲')
    await replaceText(user, within(rowOnDayA).getByLabelText('Sets'), '3')

    // Act
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    const rowOnDayB = exerciseGroup('Day 2', 4)
    await user.type(within(rowOnDayB).getByLabelText('Name'), '卧推')
    await user.tab()

    // Assert
    expect(within(rowOnDayB).getByLabelText('Name')).toHaveProperty('value', '卧推')
    expect(within(rowOnDayB).getByLabelText('Sets')).toHaveProperty('value', '5')
  })

  it('should leave a new row alone while its name only passes through the name of an exercise', async () => {
    // Arrange — the squat at three sets
    const user = userEvent.setup()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={() => undefined}
      />
    )
    await replaceText(user, within(exerciseGroup('Day 1', 1)).getByLabelText('Sets'), '3')

    // Act
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    const newRow = exerciseGroup('Day 2', 4)
    await user.type(within(newRow).getByLabelText('Name'), 'Squat Jump')
    await replaceText(user, within(newRow).getByLabelText('Reps'), '8')

    // Assert — a row of its own, and the squat as it was
    expect(within(newRow).getByLabelText('Sets')).toHaveProperty('value', '5')
    expect(within(exerciseGroup('Day 1', 1)).getByLabelText('Reps')).toHaveProperty('value', '5')
  })

  it('should put a new row defined otherwise, then named like an exercise, under the later row, and move there', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={onSave}
      />
    )
    // Bench press is on day A alone, 5×5.
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    const newRow = exerciseGroup('Day 2', 4)
    await replaceText(user, within(newRow).getByLabelText('Sets'), '3')
    await user.type(within(newRow).getByLabelText('Name'), 'Bench Press')

    await user.click(saveButton())

    expect(onSave).not.toHaveBeenCalled()
    const problem = within(newRow).getByText(
      'expected "bench-press" defined as on the first day that runs it'
    )
    expect(document.activeElement).toBe(problem)

    // The sets changed on either row settle it for both.
    await replaceText(user, within(newRow).getByLabelText('Sets'), '4')
    await user.click(saveButton())
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('should change an exercise on every day it is done, and on no other, when it is changed on one', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={onSave}
      />
    )
    const daySquatSets = within(exerciseGroup('Day 2', 1)).getByLabelText('Sets')

    await user.clear(daySquatSets)
    await user.type(daySquatSets, '3')
    await user.click(saveButton())

    expect(
      TrainingPlanDefinition.daysOf(savedBy(onSave)).map((day) =>
        TrainingPlanDefinition.Day.exercisesOf(day).map(TrainingPlanDefinition.Exercise.setsOf)
      )
    ).toEqual([
      [3, 5, 5],
      [3, 5, 1],
    ])
  })

  it("should reorder a day's exercises and remove one", async () => {
    // Arrange
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={onSave}
      />
    )

    // Act
    await user.click(screen.getByRole('button', { name: 'Move Deadlift in day B earlier' }))
    await user.click(screen.getByRole('button', { name: 'Remove Bench Press in day A' }))
    await user.click(saveButton())

    // Assert
    expect(
      TrainingPlanDefinition.daysOf(savedBy(onSave)).map((day) =>
        TrainingPlanDefinition.Day.exercisesOf(day).map(
          TrainingPlanDefinition.Exercise.exerciseIdOf
        )
      )
    ).toEqual([
      ['squat', 'barbell-row'],
      ['squat', 'deadlift', 'overhead-press'],
    ])
  })

  it('should disable every field and action while the training plan definition is saving', () => {
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-1"
        onSave={() => undefined}
        pending
      />
    )

    const controls = [
      ...screen.getAllByRole('textbox'),
      ...screen.getAllByRole('combobox'),
      ...screen.getAllByRole('button'),
    ]
    expect(controls.length).toBeGreaterThan(0)
    for (const control of controls) expect(control.matches(':disabled')).toBe(true)
  })

  it('should offer cancel when given one', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn<() => void>()
    render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-new"
        onSave={() => undefined}
        onCancel={onCancel}
      />
    )

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('should seed an unedited form again when the program it edits changes elsewhere', async () => {
    // Arrange
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    const { rerender } = render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-new"
        onSave={onSave}
      />
    )

    // Act
    rerender(
      <TrainingPlanDefinitionEditor
        current={strongLiftsRetitled}
        newPlanDefinitionId="plan-new"
        onSave={onSave}
      />
    )
    await user.click(saveButton())

    // Assert
    expect(screen.getByLabelText('Title')).toHaveProperty('value', 'My 5×5')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(savedBy(onSave)).toMatchObject({ id: strongLifts.id, title: 'My 5×5' })
  })

  it('should refuse to save an edited form over a program changed elsewhere, and offer to load it', async () => {
    // Arrange — the title edited here, then the program retitled elsewhere
    const user = userEvent.setup()
    const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
    const { rerender } = render(
      <TrainingPlanDefinitionEditor
        current={strongLifts}
        newPlanDefinitionId="plan-new"
        onSave={onSave}
      />
    )
    await user.type(screen.getByLabelText('Title'), ' (mine)')
    rerender(
      <TrainingPlanDefinitionEditor
        current={strongLiftsRetitled}
        newPlanDefinitionId="plan-new"
        onSave={onSave}
      />
    )

    // Act
    const refusal = screen.getByRole('alert').textContent
    const saveDisabled = saveButton().matches(':disabled')
    await user.click(screen.getByRole('button', { name: 'Load the changed program' }))

    // Assert — the edit is dropped for the program as it is now
    expect(refusal).toContain('changed on another device')
    expect(saveDisabled).toBe(true)
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Title')).toHaveProperty('value', 'My 5×5')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(saveButton().matches(':disabled')).toBe(false)
  })
})

// Helpers

const strongLifts = StrongLifts5x5.trainingPlanDefinition('plan-1')

/** StrongLifts as retitled elsewhere, under the same id. */
const strongLiftsRetitled = made(
  TrainingPlanDefinition.make({
    planDefinitionId: strongLifts.id,
    title: 'My 5×5',
    trainingPlanDefinitionDays: TrainingPlanDefinition.daysOf(strongLifts),
  })
)

/** The editor over StrongLifts, with who uses it and what it saves to. */
const renderStrongLiftsEditor = (): {
  readonly user: ReturnType<typeof userEvent.setup>
  readonly onSave: Mock<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>
} => {
  const user = userEvent.setup()
  const onSave = vi.fn<(trainingPlanDefinition: TrainingPlanDefinition.Type) => void>()
  render(
    <TrainingPlanDefinitionEditor
      current={strongLifts}
      newPlanDefinitionId="plan-1"
      onSave={onSave}
    />
  )
  return { user, onSave }
}

/** Replaces what `field` holds with `text`, as a person would. */
const replaceText = async (
  user: ReturnType<typeof userEvent.setup>,
  field: HTMLElement,
  text: string
): Promise<void> => {
  await user.clear(field)
  await user.type(field, text)
}

/** The save action. */
const saveButton = (): HTMLElement => screen.getByRole('button', { name: 'Save' })

/** The training plan definition the editor saved first. */
const savedBy = (onSave: {
  readonly mock: { readonly calls: readonly (readonly [TrainingPlanDefinition.Type])[] }
}): TrainingPlanDefinition.Type => {
  const saved = onSave.mock.calls[0]?.[0]
  if (saved === undefined) throw new Error('nothing saved')
  return saved
}

/** The fieldset of the Nth (1-based) exercise row of a day's fieldset. */
const exerciseGroup = (dayLegend: string, position: number): HTMLElement =>
  within(screen.getByRole('group', { name: dayLegend })).getByRole('group', {
    name: `Exercise ${position}`,
  })

/** What an exercise (definition) holds, as its getters read it. */
const describeExercise = (
  exercise: TrainingPlanDefinition.Exercise.Type
): Readonly<Record<string, unknown>> => {
  const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(exercise)
  return {
    exerciseId: TrainingPlanDefinition.Exercise.exerciseIdOf(exercise),
    name: ExerciseConcept.nameOf(TrainingPlanDefinition.Exercise.exerciseConceptOf(exercise)),
    setsByReps: `${TrainingPlanDefinition.Exercise.setsOf(exercise)}×${TrainingPlanDefinition.Exercise.repsOf(exercise)}`,
    unit: TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule),
    minimumLoad: TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule),
  }
}
