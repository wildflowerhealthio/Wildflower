import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ExerciseConcept, ExerciseRequest, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import {
  type FakeFhirServer,
  resourceTypeOfWire,
} from '../../../../fake-fhir-server.test-helpers.ts'
import {
  currentRoute,
  decodedOfType,
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  exerciseRequestWireSchema,
  loadsByExerciseId,
  loadsOf,
  mountStrengthApp,
  PATIENT_ID,
  SEEDED_PLAN_DEFINITION_ID,
  seededExerciseRequests,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  tabLink,
  trainingPlanDefinitionWireSchema,
} from '../../../../strength-app.test-helpers.ts'

/**
 * The Plan tab: an edited program saved and started, driven through
 * the app's router over the in-memory FHIR server (see
 * `strength-app.test-helpers.ts`).
 */

let server: FakeFhirServer

beforeEach(() => {
  server = startStrengthTest()
})

afterEach(endStrengthTest)

describe('PlanTab', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should open Plan at /patients/$patientId/plan', async () => {
    // Arrange
    seedStartedLifter(server)

    // Act
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })

    // Assert
    expect(await screen.findByLabelText('Title')).toBeDefined()
    expect(tabLink('Plan').getAttribute('aria-current')).toBe('page')
    expect(currentRoute()).toBe(`patients/${PATIENT_ID}/plan`)
    expect(screen.queryByRole('heading', { name: 'Workout A' })).toBeNull()
  })

  it('should keep the day due and a failure count when the program is saved unchanged and started at the same loads', async () => {
    // Arrange — Workout A performed with the squat failed, so Workout B is due
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, {
      squat: [5, 5, 5, 5, 4],
      'bench-press': [5, 5, 5, 5, 5],
      'barbell-row': [5, 5, 5, 5, 5],
    })
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout B' })
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    const exerciseRequestIdsBefore = server.storedIds('ServiceRequest')

    // Act
    await user.click(tabLink('Plan'))
    await screen.findByLabelText('Title')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(await screen.findByRole('button', { name: 'Start program' }))

    // Assert — the same workout is due, with the squat's failure still counted
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(currentRoute()).toBe(`patients/${PATIENT_ID}/today`)
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toEqual([])
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(server.storedIds('ServiceRequest')).toEqual(exerciseRequestIdsBefore)
  })

  it('should revoke and start again only the lift whose load is changed when the program is saved unchanged', async () => {
    // Arrange — Workout A performed with the squat failed, so Workout B is due
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, {
      squat: [5, 5, 5, 5, 4],
      'bench-press': [5, 5, 5, 5, 5],
      'barbell-row': [5, 5, 5, 5, 5],
    })
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout B' })

    // Act — save as it is, then start with the deadlift 10 lb heavier
    await user.click(tabLink('Plan'))
    await screen.findByLabelText('Title')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const deadliftLoad = await screen.findByLabelText('Deadlift (lb)')
    await user.clear(deadliftLoad)
    await user.type(deadliftLoad, '105')
    await user.click(screen.getByRole('button', { name: 'Start program' }))

    // Assert — one batch, of the deadlift's two requests alone; the day due
    // and the squat's failure are as they were
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(server.writes).toHaveLength(1)
    expect(
      decodedOfType(server.writes[0], 'ServiceRequest', exerciseRequestWireSchema).map(
        (exerciseRequest) => [exerciseRequest.status, loadsByExerciseId([exerciseRequest])]
      )
    ).toEqual([
      ['revoked', { deadlift: 95 }],
      ['active', { deadlift: 105 }],
    ])
  })

  it('should fix the loads of a failed start, so its retry writes the same requests', async () => {
    // Arrange — a start with the deadlift 10 lb heavier, its revoke refused
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const deadliftLoad = await screen.findByLabelText('Deadlift (lb)')
    await user.clear(deadliftLoad)
    await user.type(deadliftLoad, '105')
    server.rejectOnce('ServiceRequest')
    await user.click(screen.getByRole('button', { name: 'Start program' }))
    expect(await screen.findAllByText(/1 of 2 batch entries were rejected/)).not.toHaveLength(0)
    const startButton = screen.getByRole('button', { name: 'Start program' })
    await waitFor(() => {
      expect(startButton).toHaveProperty('disabled', false)
    })

    // Act — the load cannot be put back to 95 between the attempts; the retry
    expect(screen.getByText(/its loads can’t be changed/)).toBeDefined()
    const fixedDeadliftLoad = screen.getByLabelText('Deadlift (lb)')
    expect(fixedDeadliftLoad).toHaveProperty('value', '105')
    expect(fixedDeadliftLoad.matches(':disabled')).toBe(true)
    await user.click(startButton)

    // Assert — the retry wrote the first batch again, and one deadlift is active, at 105
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(
      loadsByExerciseId(
        server
          .stored('ServiceRequest', exerciseRequestWireSchema)
          .filter(({ status }) => status === 'active')
      )
    ).toStrictEqual({ ...loadsOf(StrongLifts5x5.STARTING_LOADS), deadlift: 105 })
    expect(server.storedIds('ServiceRequest')).toHaveLength(6)
  })

  it('should edit the program in place on a title change, keeping the day due and every failure count', async () => {
    // Arrange
    const user = userEvent.setup()
    const exerciseRequestIdsBefore = seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })

    // Act
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await saveAndStart(user)

    // Assert — one batch, of the PlanDefinition alone, under the id it had
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(currentRoute()).toBe(`patients/${PATIENT_ID}/today`)
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    expect(
      decodedOfType(server.writes[0], 'PlanDefinition', trainingPlanDefinitionWireSchema).map(
        ({ id, url, title: savedTitle }) => ({ id, url, title: savedTitle })
      )
    ).toEqual([
      {
        id: SEEDED_PLAN_DEFINITION_ID,
        url: seededTrainingPlanDefinitionUrl(),
        title: 'My 5×5',
      },
    ])
    expect(server.writes[0]).toHaveLength(1)
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(server.storedIds('ServiceRequest')).toEqual(exerciseRequestIdsBefore)
  })

  it('should keep every request when a lift’s rule changes, and count its failures against the new rule', async () => {
    // Arrange
    const user = userEvent.setup()
    const exerciseRequestIdsBefore = seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the squat deloads after two failures, on both days it is run
    for (const dayLegend of ['Day 1', 'Day 2']) {
      const failuresBeforeDeload = within(exerciseGroup(dayLegend, 1)).getByLabelText(
        'Failures before deload'
      )
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.clear(failuresBeforeDeload)
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.type(failuresBeforeDeload, '2')
    }
    await saveAndStart(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 2 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    expect(writtenResourceTypes(server.writes[0])).toEqual(['PlanDefinition'])
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(server.storedIds('ServiceRequest')).toEqual(exerciseRequestIdsBefore)
  })

  it('should start again only the lift whose sets × reps changed, in one batch with the edited program', async () => {
    // Arrange
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the deadlift, on day B alone, goes from 1×5 to 3×5
    const deadliftSets = within(exerciseGroup('Day 2', 3)).getByLabelText('Sets')
    await user.clear(deadliftSets)
    await user.type(deadliftSets, '3')
    await saveAndStart(user)

    // Assert — the day due and the squat's failure are kept; the deadlift
    // alone is revoked and started again, at its load, for 3×5
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    expect(writtenResourceTypes(server.writes[0])).toEqual([
      'PlanDefinition',
      'ServiceRequest',
      'ServiceRequest',
    ])
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(
      decodedOfType(server.writes[0], 'ServiceRequest', exerciseRequestWireSchema).map(
        (exerciseRequest) => [
          exerciseRequest.status,
          loadsByExerciseId([exerciseRequest]),
          ExerciseRequest.setsOf(exerciseRequest),
          ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest),
        ]
      )
    ).toEqual([
      ['revoked', { deadlift: 95 }, 1, seededTrainingPlanDefinitionUrl()],
      ['active', { deadlift: 95 }, 3, seededTrainingPlanDefinitionUrl()],
    ])
  })

  it('should start a request for an added exercise alone, keeping the rest', async () => {
    // Arrange
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — a front squat on day B, started at 65 lb
    await user.click(screen.getByRole('button', { name: 'Add exercise to day B' }))
    await user.type(within(exerciseGroup('Day 2', 4)).getByLabelText('Name'), 'Front Squat')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.type(await screen.findByLabelText('Front Squat (lb)'), '65')
    await user.click(screen.getByRole('button', { name: 'Start program' }))

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Front Squat')).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    expect(
      decodedOfType(server.writes[0], 'ServiceRequest', exerciseRequestWireSchema).map(
        (exerciseRequest) => [exerciseRequest.status, loadsByExerciseId([exerciseRequest])]
      )
    ).toEqual([['active', { 'front-squat': 65 }]])
  })

  it('should revoke the request of a removed exercise, keeping the rest', async () => {
    // Arrange
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act
    await user.click(screen.getByRole('button', { name: 'Remove Bench Press in day A' }))
    await saveAndStart(user)

    // Assert — the bench press's active request is revoked and its closed one
    // left as it was
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    expect(
      decodedOfType(server.writes[0], 'ServiceRequest', exerciseRequestWireSchema).map(
        (exerciseRequest) => [exerciseRequest.status, loadsByExerciseId([exerciseRequest])]
      )
    ).toEqual([['revoked', { 'bench-press': 50 }]])
    expect(
      Object.fromEntries(
        server
          .stored('ServiceRequest', exerciseRequestWireSchema)
          .filter(
            (exerciseRequest) =>
              ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === 'bench-press'
          )
          .map((exerciseRequest) => [exerciseRequest.status, loadsByExerciseId([exerciseRequest])])
      )
    ).toEqual({ completed: { 'bench-press': 45 }, revoked: { 'bench-press': 50 } })
    expect(
      server
        .stored('ServiceRequest', exerciseRequestWireSchema)
        .filter(({ status }) => status === 'active')
        .map((exerciseRequest) => ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)))
        .toSorted()
    ).toEqual(['barbell-row', 'deadlift', 'overhead-press', 'squat'])
  })

  it('should follow the latest workout’s day when a day is added after it', async () => {
    // Arrange — Workouts A and B done, so A would be due next
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    seedWorkout(server, {
      squat: [5, 5, 5, 5, 4],
      'overhead-press': [5, 5, 5, 5, 5],
      deadlift: [5],
    })
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — a day C of squats, after B
    await user.click(screen.getByRole('button', { name: 'Add day' }))
    await user.click(screen.getByRole('button', { name: 'Add exercise to day C' }))
    await user.type(within(exerciseGroup('Day 3', 1)).getByLabelText('Name'), 'Squat')
    await saveAndStart(user)

    // Assert — C follows B, the squat's two failures still counted
    expect(await screen.findByRole('heading', { name: 'Workout C' })).toBeDefined()
    expect(screen.getByText('Failure 2 of 3 before a deload')).toBeDefined()
    expect(writtenResourceTypes(server.writes[0])).toEqual(['PlanDefinition'])
  })

  it('should start at the first day when the latest workout’s day is relabelled, keeping the failure counts', async () => {
    // Arrange — Workout A done, so B would be due next
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — day A becomes Heavy
    const dayLabel = within(screen.getByRole('group', { name: 'Day 1' })).getByLabelText('Label')
    await user.clear(dayLabel)
    await user.type(dayLabel, 'HEAVY')
    await saveAndStart(user)

    // Assert — no day is labelled A now, so the cycle starts at its first day
    expect(await screen.findByRole('heading', { name: 'Workout HEAVY' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(writtenResourceTypes(server.writes[0])).toEqual(['PlanDefinition'])
  })

  it('should show a workout done before an edit as it was judged, under its own day', async () => {
    // Arrange — Workout A done with the squat failed at 45 lb, 5×5
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the squat goes to 3×5 and day A becomes Heavy; then the history
    for (const dayLegend of ['Day 1', 'Day 2']) {
      const squatSets = within(exerciseGroup(dayLegend, 1)).getByLabelText('Sets')
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.clear(squatSets)
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.type(squatSets, '3')
    }
    const dayLabel = within(screen.getByRole('group', { name: 'Day 1' })).getByLabelText('Label')
    await user.clear(dayLabel)
    await user.type(dayLabel, 'HEAVY')
    await saveAndStart(user)
    await screen.findByRole('heading', { name: 'Workout HEAVY' })
    await user.click(tabLink('Workouts'))

    // Assert — the workout keeps its day, and the squat its load, 5×5 and failure
    expect(await screen.findByText(/^Workout A · /)).toBeDefined()
    // The progress card above the history names the squat too: take the history's row.
    const squatRow = screen
      .getAllByText('Squat')
      .map((squatName) => squatName.closest('li'))
      .find((row) => row?.textContent.includes('5/5/5/5/4'))
    if (squatRow === undefined || squatRow === null) throw new Error('no row for the squat')
    expect(squatRow.textContent).toContain('45 lb · 5×5 · 5/5/5/5/4')
    expect(within(squatRow).getByRole('status').textContent?.trim()).toBe('Error: Failed')
  })

  it('should keep a failed edit’s start on screen, so its retry writes the same batch', async () => {
    // Arrange — the deadlift goes to 3×5, and the revoke of its old request is refused
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')
    const deadliftSets = within(exerciseGroup('Day 2', 3)).getByLabelText('Sets')
    await user.clear(deadliftSets)
    await user.type(deadliftSets, '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    server.rejectOnce('ServiceRequest')
    await user.click(await screen.findByRole('button', { name: 'Start program' }))
    expect(await screen.findAllByText(/1 of 3 batch entries were rejected/)).not.toHaveLength(0)
    const startButton = screen.getByRole('button', { name: 'Start program' })
    await waitFor(() => {
      expect(startButton).toHaveProperty('disabled', false)
    })

    // Act — the edited program has landed, its start still shown; the retry
    expect(server.stored('PlanDefinition', trainingPlanDefinitionWireSchema)).toHaveLength(1)
    await user.click(startButton)

    // Assert — the same batch again, and one deadlift request active, for 3×5
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(
      server
        .stored('ServiceRequest', exerciseRequestWireSchema)
        .filter(
          (exerciseRequest) =>
            exerciseRequest.status === 'active' &&
            ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === 'deadlift'
        )
        .map(ExerciseRequest.setsOf)
    ).toEqual([3])
  })

  it('should write a different program as a new PlanDefinition, revoking every request, in one batch', async () => {
    // Arrange — active requests whose PlanDefinition the server does not hold
    const user = userEvent.setup()
    for (const exerciseRequest of seededExerciseRequests()) server.seedResource(exerciseRequest)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act
    await user.click(screen.getByRole('button', { name: 'Start from StrongLifts 5×5' }))
    await saveAndStart(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(server.writes).toHaveLength(1)
    const [startedTrainingPlanDefinition] = decodedOfType(
      server.writes[0],
      'PlanDefinition',
      trainingPlanDefinitionWireSchema
    )
    if (startedTrainingPlanDefinition === undefined) throw new Error('no PlanDefinition written')
    expect(startedTrainingPlanDefinition.id).not.toBe(SEEDED_PLAN_DEFINITION_ID)
    const changedExerciseRequests = decodedOfType(
      server.writes[0],
      'ServiceRequest',
      exerciseRequestWireSchema
    )
    expect(
      changedExerciseRequests
        .filter(({ status }) => status === 'revoked')
        .map(({ id }) => id)
        .toSorted()
    ).toEqual(
      seededExerciseRequests()
        .map(({ id }) => id)
        .toSorted()
    )
    const startedExerciseRequests = changedExerciseRequests.filter(
      ({ status }) => status === 'active'
    )
    expect(loadsByExerciseId(startedExerciseRequests)).toStrictEqual(
      loadsOf(StrongLifts5x5.STARTING_LOADS)
    )
    expect(
      new Set(startedExerciseRequests.map(ExerciseRequest.trainingPlanDefinitionUrlOf))
    ).toEqual(new Set([startedTrainingPlanDefinition.url]))
  })
})

// Helpers

/**
 * Seed a lifter who has performed Workout A with the squat failed, so
 * Workout B is due with "Failure 1 of 3"; returns the `ServiceRequest` ids
 * stored.
 */
const seedLifterWithSquatFailed = (seededServer: FakeFhirServer): readonly string[] => {
  seedStartedLifter(seededServer)
  seedWorkout(seededServer, {
    squat: [5, 5, 5, 5, 4],
    'bench-press': [5, 5, 5, 5, 5],
    'barbell-row': [5, 5, 5, 5, 5],
  })
  return seededServer.storedIds('ServiceRequest')
}

/** The url of the seeded lifter's training plan definition. */
const seededTrainingPlanDefinitionUrl = (): string =>
  StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID).url

/** Save the program as edited, then start it at the loads suggested. */
const saveAndStart = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await user.click(await screen.findByRole('button', { name: 'Start program' }))
}

/** The editor's group of the `position`th exercise (from 1) of the day under `dayLegend`. */
const exerciseGroup = (dayLegend: string, position: number): HTMLElement =>
  within(screen.getByRole('group', { name: dayLegend })).getByRole('group', {
    name: `Exercise ${position}`,
  })

/** The resource type of each resource in one written batch, in order. */
const writtenResourceTypes = (batch: readonly unknown[] | undefined): readonly string[] =>
  (batch ?? []).map(resourceTypeOfWire)
