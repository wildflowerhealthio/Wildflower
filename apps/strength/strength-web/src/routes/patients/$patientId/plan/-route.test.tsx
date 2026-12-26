import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  Load,
  StrongLifts5x5,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { made, someOrFail } from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime, Option, Schema } from 'effect'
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
  exerciseSetObservationWireSchema,
  loadsByExerciseId,
  loadsOf,
  mountStrengthApp,
  PATIENT_ID,
  SEEDED_PLAN_DEFINITION_ID,
  seededExerciseRequests,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  submitWorkoutWithSetsNotEntered,
  tabLink,
  tapEverySet,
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

afterEach(() => {
  focusManager.setFocused(undefined)
  endStrengthTest()
})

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
    const startButton = await screen.findByRole('button', { name: 'Save program' })
    const unsavedLineShown = screen.queryByText(UNSAVED_LINE) !== null
    await user.click(startButton)

    // Assert — the same workout is due, with the squat's failure still counted
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(currentRoute()).toBe(`patients/${PATIENT_ID}/today`)
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
    expect(unsavedLineShown).toBe(false)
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
    await user.click(screen.getByRole('button', { name: 'Save program' }))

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
    await user.click(screen.getByRole('button', { name: 'Save program' }))
    expect(await screen.findAllByText(/The server refused this/)).not.toHaveLength(0)
    const startButton = screen.getByRole('button', { name: 'Save program' })
    await waitFor(() => {
      expect(startButton).toHaveProperty('disabled', false)
    })

    // Act — the load cannot be put back to 95 between the attempts; the retry
    expect(screen.getByText(/Its loads can’t be changed/)).toBeDefined()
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
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const startButton = await screen.findByRole('button', { name: 'Save program' })
    const writesBeforeStart = server.writes.length
    const unsavedLineShown = screen.queryByText(UNSAVED_LINE) !== null
    await user.click(startButton)

    // Assert — nothing written until the start, said above it; then one
    // batch, of the PlanDefinition alone, under the id it had
    expect(writesBeforeStart).toBe(0)
    expect(unsavedLineShown).toBe(true)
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

  it('should save a change of sets made on one day to a lift done on both', async () => {
    // Arrange — the squat opens both days of StrongLifts
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act
    const squatSets = within(exerciseGroup('Day 1', 1)).getByLabelText('Sets')
    await user.clear(squatSets)
    await user.type(squatSets, '3')

    // Assert — the other day follows at once, and the program saves
    expect(within(exerciseGroup('Day 2', 1)).getByLabelText('Sets')).toHaveProperty('value', '3')
    await saveAndStart(user)
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(
      server
        .stored('ServiceRequest', exerciseRequestWireSchema)
        .filter(({ status }) => status === 'active')
        .map((exerciseRequest) => [
          ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)),
          ExerciseRequest.setsOf(exerciseRequest),
        ])
        .filter(([exerciseId]) => exerciseId === 'squat')
    ).toEqual([['squat', 3]])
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
    await user.click(screen.getByRole('button', { name: 'Save program' }))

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

    // Assert — the workout keeps its day, and the squat its load, reps and failure
    expect(await screen.findByText(/^Workout A · /)).toBeDefined()
    // The progress card above the history names the squat too: take the history's row.
    const squatRow = screen
      .getAllByText('Squat')
      .map((squatName) => squatName.closest('li'))
      .find((row) => row?.textContent.includes('45 lb 5/'))
    if (squatRow === undefined || squatRow === null) throw new Error('no row for the squat')
    expect(squatRow.textContent).toContain('45 lb 5/5/5/5/4')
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
    await user.click(await screen.findByRole('button', { name: 'Save program' }))
    expect(await screen.findAllByText(/The server refused this/)).not.toHaveLength(0)
    const startButton = screen.getByRole('button', { name: 'Save program' })
    await waitFor(() => {
      expect(startButton).toHaveProperty('disabled', false)
    })

    // Act — nothing of it has landed, its save still shown; the retry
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

  it('should keep an edit on screen, and save it on a retry, when the server stops as it is saved and comes back', async () => {
    // Arrange — retitled, and the server gone from the moment it is saved
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const saveButton = await screen.findByRole('button', { name: 'Save program' })
    server.loseNextRequest()
    server.failSearches()

    // Act
    await user.click(saveButton)

    // Assert — it says what failed, and the edit is still there to save
    expect(await screen.findByText(/^Could not load your training: /)).toBeDefined()
    expect(await screen.findAllByText(/The server gave no answer/)).not.toHaveLength(0)
    expect(screen.getByText('My 5×5')).toBeDefined()

    // Assert — but not over a record that may have changed
    expect(screen.getByRole('button', { name: 'Save program' }).matches(':disabled')).toBe(true)

    // Act — the server is back
    server.failSearches(() => false)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save program' }).matches(':disabled')).toBe(false)
    })
    await user.click(screen.getByRole('button', { name: 'Save program' }))

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(
      server.stored('PlanDefinition', trainingPlanDefinitionWireSchema).map((plan) => plan.title)
    ).toEqual(['My 5×5'])
  })

  it('should write a different program as a new PlanDefinition, revoking every request, in one batch', async () => {
    // Arrange — active requests whose PlanDefinition the server does not hold
    const user = userEvent.setup()
    for (const exerciseRequest of seededExerciseRequests()) server.seedResource(exerciseRequest)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act
    await user.click(screen.getByRole('button', { name: 'Start from StrongLifts 5×5' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(await screen.findByRole('button', { name: 'Start program' }))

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

  it('should say the next failed workout deloads when an edit lowers the limit to the failures counted', async () => {
    // Arrange — Workout A with the row failed at 65 lb, then Workout B: A is due
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, {
      squat: [5, 5, 5, 5, 5],
      'bench-press': [5, 5, 5, 5, 5],
      'barbell-row': [5, 5, 5, 5, 4],
    })
    seedWorkout(server, {})
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the row, on day A alone, deloads after one failure
    const failuresBeforeDeload = within(exerciseGroup('Day 1', 3)).getByLabelText(
      'Failures before deload'
    )
    await user.clear(failuresBeforeDeload)
    await user.type(failuresBeforeDeload, '1')
    await saveAndStart(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(screen.getByText('1 failure in a row: the next failed workout deloads')).toBeDefined()
    expect(screen.queryByText(/Failure 1 of 1/)).toBeNull()
  })

  it('should seed an unedited form again when the program changes on another device, so a save overwrites nothing', async () => {
    // Arrange — the Plan tab open over StrongLifts
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')
    expect(deadliftSetsField()).toHaveProperty('value', '1')

    // Act — the deadlift goes to 3×5 on another device, and the record is read again
    editDeadliftElsewhere(server)
    readRecordAgain()
    await waitFor(() => {
      expect(deadliftSetsField()).toHaveProperty('value', '3')
    })
    await saveAndStart(user)

    // Assert — the other device's program stands, and nothing was written here
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(server.writes).toEqual([])
    expect(storedDeadliftSets(server)).toEqual({ planDefinition: 3, activeRequests: [3] })
  })

  it('should refuse to save an edited form over a program changed on another device, and offer to load it', async () => {
    // Arrange — the title edited here, then the deadlift changed elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    editDeadliftElsewhere(server)
    readRecordAgain()

    // Act
    const refusal = await screen.findByText(/changed on another device since you began this edit/)
    const saveDisabled = screen.getByRole('button', { name: 'Save' }).matches(':disabled')
    await user.click(screen.getByRole('button', { name: 'Load the changed program' }))

    // Assert — the form shows the program as it is now, and nothing was written
    expect(refusal).toBeDefined()
    expect(saveDisabled).toBe(true)
    expect(screen.getByLabelText('Title')).toHaveProperty('value', 'StrongLifts 5×5')
    expect(deadliftSetsField()).toHaveProperty('value', '3')
    expect(server.writes).toEqual([])
    expect(storedDeadliftSets(server)).toEqual({ planDefinition: 3, activeRequests: [3] })
  })

  it('should give a saved edit back to the editor when the program changes on another device before it starts', async () => {
    // Arrange — the title edited and saved, its start on screen
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('button', { name: 'Save program' })

    // Act
    editDeadliftElsewhere(server)
    readRecordAgain()

    // Assert — the editor over the program as it is now, saying the edit was not saved
    expect(await screen.findByText(/before your edit was saved/)).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Save program' })).toBeNull()
    expect(screen.getByLabelText('Title')).toHaveProperty('value', 'StrongLifts 5×5')
    expect(deadliftSetsField()).toHaveProperty('value', '3')
    expect(server.writes).toEqual([])
  })

  it('should leave every request active when the server refuses some of an edit, and save it whole on a retry', async () => {
    // Arrange — retitled, then started with every lift 5 lb heavier, so every
    // request is revoked and started again; the server refuses every one started
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    for (const [exerciseName, load] of HEAVIER_LOADS) {
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      const loadField = await screen.findByLabelText(`${exerciseName} (lb)`)
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.clear(loadField)
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.type(loadField, String(load))
    }
    server.rejectInNextBatch(isActiveServiceRequest)
    await user.click(screen.getByRole('button', { name: 'Save program' }))
    expect(await screen.findAllByText(/The server refused this/)).not.toHaveLength(0)
    const startButton = screen.getByRole('button', { name: 'Save program' })
    await waitFor(() => {
      expect(startButton).toHaveProperty('disabled', false)
    })

    // Act — the save is still on screen, its loads fixed
    const activeAfterFailure = server
      .stored('ServiceRequest', exerciseRequestWireSchema)
      .filter(({ status }) => status === 'active')
    const overtakenShown = screen.queryByText(/changed on another device/) !== null
    await user.click(startButton)

    // Assert — the retry wrote the same batch, and every lift is active at its new load
    expect(loadsByExerciseId(activeAfterFailure)).toStrictEqual(
      loadsOf(StrongLifts5x5.STARTING_LOADS)
    )
    expect(overtakenShown).toBe(false)
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(server.storedIds('PlanDefinition')).toEqual([SEEDED_PLAN_DEFINITION_ID])
    expect(
      loadsByExerciseId(
        server
          .stored('ServiceRequest', exerciseRequestWireSchema)
          .filter(({ status }) => status === 'active')
      )
    ).toStrictEqual(
      Object.fromEntries(HEAVIER_LOADS.map(([, load, exerciseId]) => [exerciseId, load]))
    )
  })

  it('should say an edit may have been saved when another device changes the program after its start failed', async () => {
    // Arrange — retitled, started with the deadlift heavier, one request refused
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const deadliftLoad = await screen.findByLabelText('Deadlift (lb)')
    await user.clear(deadliftLoad)
    await user.type(deadliftLoad, '105')
    server.rejectOnce('ServiceRequest')
    await user.click(screen.getByRole('button', { name: 'Save program' }))
    expect(await screen.findAllByText(/The server refused this/)).not.toHaveLength(0)

    // Act
    editDeadliftElsewhere(server)
    readRecordAgain()

    // Assert
    expect(await screen.findByText(/your edit may or may not have been saved/)).toBeDefined()
    expect(screen.queryByText(/so your edit was not saved/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save program' })).toBeNull()
  })

  it('should start a renamed lift again under its new name, so its sets are stored under it', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the bench press renamed, then a workout with its sets done
    const benchName = within(exerciseGroup('Day 1', 2)).getByLabelText('Name')
    await user.clear(benchName)
    await user.type(benchName, 'Incline Bench Press')
    await saveAndStart(user)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Incline Bench Press', 5)
    await submitWorkoutWithSetsNotEntered(user)
    await screen.findByRole('heading', { name: 'Workout A done' })

    // Assert — the old request revoked, the new one and its sets named anew
    expect(
      decodedOfType(server.writes[0], 'ServiceRequest', exerciseRequestWireSchema).map(
        (exerciseRequest) => [
          exerciseRequest.status,
          ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)),
          ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest)),
        ]
      )
    ).toEqual([
      ['revoked', 'bench-press', 'Bench Press'],
      ['active', 'bench-press', 'Incline Bench Press'],
    ])
    expect(
      new Set(
        server
          .stored('Observation', exerciseSetObservationWireSchema)
          .map((exerciseSetObservation) =>
            ExerciseConcept.nameOf(ExerciseSetObservation.exerciseOf(exerciseSetObservation))
          )
      )
    ).toEqual(new Set(['Incline Bench Press']))
  })

  it('should say a lift at its lowest load holds, once an edit lowers its limit to the failures counted', async () => {
    // Arrange — the squat failed once at 45 lb, its rule's floor
    const user = userEvent.setup()
    seedLifterWithSquatFailed(server)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })
    await screen.findByLabelText('Title')

    // Act — the squat deloads after one failure, on both days
    for (const dayLegend of ['Day 1', 'Day 2']) {
      const failuresBeforeDeload = within(exerciseGroup(dayLegend, 1)).getByLabelText(
        'Failures before deload'
      )
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.clear(failuresBeforeDeload)
      // oxlint-disable-next-line no-await-in-loop -- one field after the other
      await user.type(failuresBeforeDeload, '1')
    }
    await saveAndStart(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(
      screen.getByText('1 failure in a row: already at its lowest load, so a failure holds it here')
    ).toBeDefined()
    expect(screen.queryByText(/Failure 1 of 1/)).toBeNull()
  })

  it('should keep the request of a lift whose weight was changed by hand when the program is then edited', async () => {
    // Arrange — the deadlift moved from 95 to 100 lb on Today (`changeLoad`)
    const user = userEvent.setup()
    seedStartedLifter(server)
    const seeded = StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID)
    const deadliftRequest = someOrFail(
      Arr.findFirst(
        server.stored('ServiceRequest', exerciseRequestWireSchema),
        (exerciseRequest) =>
          ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === 'deadlift'
      )
    )
    const { current: closed, next: changed } = made(
      ExerciseRequest.changeLoad({
        exerciseRequest: deadliftRequest,
        progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
          someOrFail(
            TrainingPlanDefinition.exerciseOf({
              trainingPlanDefinition: seeded,
              exerciseId: 'deadlift',
            })
          )
        ),
        load: made(Load.make({ value: 100, unit: '[lb_av]' })),
        nextServiceRequestId: 'sr-deadlift-by-hand',
        authoredOn: DateTime.unsafeMake('2026-09-05T09:00:00Z'),
      })
    )
    server.seedResource(closed)
    server.seedResource(changed)
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/plan` })

    // Act — retitled, saved and started at the loads suggested
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await saveAndStart(user)

    // Assert — the batch is the PlanDefinition alone; the changed request stays active
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(writtenResourceTypes(server.writes[0])).toEqual(['PlanDefinition'])
    expect(
      server
        .stored('ServiceRequest', exerciseRequestWireSchema)
        .filter(
          (exerciseRequest) =>
            exerciseRequest.status === 'active' &&
            ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === 'deadlift'
        )
        .map((exerciseRequest) => [exerciseRequest.id, loadsByExerciseId([exerciseRequest])])
    ).toEqual([['sr-deadlift-by-hand', { deadlift: 100 }]])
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
  await user.click(await screen.findByRole('button', { name: 'Save program' }))
}

/** The editor's group of the `position`th exercise (from 1) of the day under `dayLegend`. */
const exerciseGroup = (dayLegend: string, position: number): HTMLElement =>
  within(screen.getByRole('group', { name: dayLegend })).getByRole('group', {
    name: `Exercise ${position}`,
  })

/** Each StrongLifts lift's start-form name, a load 5 lb over its template's, and its exercise id. */
const HEAVIER_LOADS: readonly (readonly [string, number, string])[] = [
  ['Squat', 50, 'squat'],
  ['Bench Press', 50, 'bench-press'],
  ['Barbell Row', 70, 'barbell-row'],
  ['Overhead Press', 50, 'overhead-press'],
  ['Deadlift', 100, 'deadlift'],
]

/** Whether a batch entry is an active `ServiceRequest`: one a start starts. */
const isActiveServiceRequest = (wire: unknown): boolean =>
  Option.isSome(
    Schema.decodeUnknownOption(
      Schema.Struct({
        resourceType: Schema.Literal('ServiceRequest'),
        status: Schema.Literal('active'),
      })
    )(wire)
  )

/** The line the start shows above "Save program" after an edit. */
const UNSAVED_LINE = /changes aren’t saved yet/

/** The editor's sets field of the deadlift, the third exercise of day B. */
const deadliftSetsField = (): HTMLElement =>
  within(exerciseGroup('Day 2', 3)).getByLabelText('Sets')

/**
 * Another device edits the seeded program in place, the deadlift from 1×5 to
 * 3×5, and starts it: the PlanDefinition rewritten, the deadlift's request
 * revoked and one for 3×5 started.
 */
const editDeadliftElsewhere = (editedServer: FakeFhirServer): void => {
  const seeded = StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID)
  const deadliftAtThreeSets = made(
    TrainingPlanDefinition.Exercise.make({
      exerciseConcept: StrongLifts5x5.EXERCISES.deadlift,
      sets: 3,
      reps: 5,
      progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
        someOrFail(
          TrainingPlanDefinition.exerciseOf({
            trainingPlanDefinition: seeded,
            exerciseId: 'deadlift',
          })
        )
      ),
    })
  )
  const edited = made(
    TrainingPlanDefinition.make({
      planDefinitionId: seeded.id,
      title: seeded.title,
      trainingPlanDefinitionDays: TrainingPlanDefinition.daysOf(seeded).map((day) =>
        made(
          TrainingPlanDefinition.Day.make({
            label: TrainingPlanDefinition.Day.labelOf(day),
            trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(day).map(
              (trainingPlanDefinitionExercise) =>
                TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise) ===
                'deadlift'
                  ? deadliftAtThreeSets
                  : trainingPlanDefinitionExercise
            ),
          })
        )
      ),
    })
  )
  const { revokedExerciseRequests, startedExerciseRequests } = made(
    ExerciseRequest.changeTrainingPlanDefinition({
      exerciseRequests: editedServer.stored('ServiceRequest', exerciseRequestWireSchema),
      subject: IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: PATIENT_ID }),
      trainingPlanDefinition: edited,
      startingLoads: StrongLifts5x5.STARTING_LOADS,
      mintServiceRequestId: (exerciseId) => `elsewhere-${exerciseId}`,
      authoredOn: DateTime.unsafeMake('2026-09-10T09:00:00Z'),
    })
  )
  for (const resource of [edited, ...revokedExerciseRequests, ...startedExerciseRequests])
    editedServer.seedResource(resource)
}

/** Read the lifter's record again, as a window regaining focus does. */
const readRecordAgain = (): void => {
  act(() => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
}

/** The deadlift's sets as the stored PlanDefinition and the active requests ask them. */
const storedDeadliftSets = (
  storingServer: FakeFhirServer
): { readonly planDefinition: number; readonly activeRequests: readonly number[] } => ({
  planDefinition: TrainingPlanDefinition.Exercise.setsOf(
    someOrFail(
      TrainingPlanDefinition.exerciseOf({
        trainingPlanDefinition: someOrFail(
          Arr.head(storingServer.stored('PlanDefinition', trainingPlanDefinitionWireSchema))
        ),
        exerciseId: 'deadlift',
      })
    )
  ),
  activeRequests: storingServer
    .stored('ServiceRequest', exerciseRequestWireSchema)
    .filter(
      (exerciseRequest) =>
        exerciseRequest.status === 'active' &&
        ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === 'deadlift'
    )
    .map(ExerciseRequest.setsOf),
})

/** The resource type of each resource in one written batch, in order. */
const writtenResourceTypes = (batch: readonly unknown[] | undefined): readonly string[] =>
  (batch ?? []).map(resourceTypeOfWire)
