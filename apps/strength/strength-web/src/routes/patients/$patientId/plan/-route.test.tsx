import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ExerciseRequest, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import type { FakeFhirServer } from '../../../../fake-fhir-server.test-helpers.ts'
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

  it('should save an edited program as a new PlanDefinition, then restart on it in one batch at the current loads', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await user.click(tabLink('Plan'))

    // Act — retitle the program and save it, then start it
    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'My 5×5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(await screen.findByRole('button', { name: 'Start program' }))

    // Assert — Today opens on the started program; the saved definition is
    // new, and the old one is left as it was
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(currentRoute()).toBe(`patients/${PATIENT_ID}/today`)
    expect(server.writes).toHaveLength(2)
    const [savedTrainingPlanDefinition] = decodedOfType(
      server.writes[0],
      'PlanDefinition',
      trainingPlanDefinitionWireSchema
    )
    expect(server.writes[0]).toHaveLength(1)
    expect(savedTrainingPlanDefinition?.title).toBe('My 5×5')
    expect(savedTrainingPlanDefinition?.id).not.toBe(SEEDED_PLAN_DEFINITION_ID)
    expect(server.storedIds('PlanDefinition')).toHaveLength(2)
    // One batch revokes every active request and starts one per exercise.
    const changedExerciseRequests = decodedOfType(
      server.writes[1],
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
    for (const exerciseRequest of startedExerciseRequests) {
      expect(ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest)).toBe(
        savedTrainingPlanDefinition?.url
      )
    }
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
})
