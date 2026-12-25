import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ServiceRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import {
  type FakeFhirServer,
  resourceTypeOfQuery,
  searchParamsOf,
} from '../../../../fake-fhir-server.test-helpers.ts'
import {
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  mountStrengthApp,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  tabLink,
} from '../../../../strength-app.test-helpers.ts'

/**
 * The Workouts tab: completed workouts read and listed, and the latest one
 * corrected or removed, driven through the app's router over the in-memory
 * FHIR server (see `strength-app.test-helpers.ts`).
 */

let server: FakeFhirServer

beforeEach(() => {
  server = startStrengthTest()
})

afterEach(endStrengthTest)

/** The id and status of a stored resource, whatever its type. */
const IdAndStatus = Schema.Struct({ id: Schema.String, status: Schema.String })

/** The status of each stored resource of a type, by id. */
const statusesOf = (
  resourceType: 'Procedure' | 'ServiceRequest' | 'Observation'
): Readonly<Record<string, string>> =>
  Object.fromEntries(server.stored(resourceType, IdAndStatus).map(({ id, status }) => [id, status]))

/** Open the lifter's Workouts tab from Today, once Today has planned `dayDue`. */
const openWorkoutsTab = async (
  user: ReturnType<typeof userEvent.setup>,
  dayDue: string
): Promise<void> => {
  mountStrengthApp(server)
  await screen.findByRole('heading', { name: `Workout ${dayDue}` })
  await user.click(tabLink('Workouts'))
  await screen.findByRole('heading', { name: 'History' })
}

/** "Remove", then "Remove workout" in the dialog that asks first. */
const removeLatestWorkout = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Remove' }))
  await user.click(
    within(screen.getByRole('dialog', { name: 'Remove Workout?' })).getByRole('button', {
      name: 'Remove workout',
    })
  )
}

describe('WorkoutsTab', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should list a completed workout under each lift’s progress, read with closed requests', async () => {
    // Arrange — one workout done, every lift met
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] })
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout B' })

    // Act
    await user.click(tabLink('Workouts'))

    // Assert
    expect(await screen.findByRole('heading', { name: /^Workout A · / })).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Progress' })).toBeDefined()
    expect(screen.getByRole('button', { name: /^Squat.*45 lb$/ })).toBeDefined()
    const serviceRequestSearches = server.searches
      .filter((query) => resourceTypeOfQuery(query) === 'ServiceRequest')
      .map(searchParamsOf)
    expect(serviceRequestSearches.some((params) => !params.has('status'))).toBe(true)
  })

  it('should offer Correct and Remove on the latest workout only', async () => {
    // Arrange — two workouts done
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act
    await openWorkoutsTab(user, 'A')

    // Assert — one pair of actions, under Workout B, the newest
    const correct = await screen.findByRole('button', { name: 'Correct' })
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
    expect(correct.closest('div')?.parentElement?.parentElement?.textContent).toMatch(
      /^Workout B · /
    )
  })

  it('should remove the latest workout in one transaction, putting its loads and the day due back', async () => {
    // Arrange — workout A done, the squat met and moved up to 50 lb
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 4] })
    await openWorkoutsTab(user, 'B')

    // Act
    await user.click(await screen.findByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('dialog', { name: 'Remove Workout?' })
    expect(within(dialog).getByRole('paragraph').textContent).toBe(
      'Workout A · Wed, Sep 2, 2026 and its 10 sets come off your record. Squat goes back to 45 lb, and Workout A is due again.'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — one transaction; everything the workout wrote is withdrawn or reopened
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'entered-in-error' })
    expect(new Set(Object.values(statusesOf('Observation')))).toEqual(new Set(['entered-in-error']))
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
      'sr-bench-press': 'active',
    })
    // Withdrawn, not unreadable: no notice counts them.
    expect(screen.queryByText(/could not be read/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()

    // Today plans workout A again, at the load from before it
    await user.click(tabLink('Today'))
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(screen.getAllByText('45 lb')).toHaveLength(2)
    expect(screen.queryByText('50 lb')).toBeNull()
    expect(screen.queryByText(/could not be read/)).toBeNull()
  })

  it('should correct a set of the latest workout, showing the decision it changes before saving', async () => {
    // Arrange — workout A done, the squat met and moved up to 50 lb
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await user.click(await screen.findByRole('button', { name: 'Correct' }))
    expect(
      screen.getByRole('heading', { name: 'Correct Workout A · Wed, Sep 2, 2026' })
    ).toBeDefined()
    const decisions = screen.getByRole('region', { name: 'After Saving' })
    expect(decisions.textContent).toContain('45 lb → 50 lb · 5/5/5/5/5')
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)

    // Act — the fifth squat set was three reps
    await user.click(screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 5 reps' })).getByRole('button', {
        name: '3',
      })
    )
    expect(decisions.textContent).toContain('45 lb · 5/5/5/5/3 · was Increase')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — back on the history, the workout as corrected
    expect(await screen.findByText(/45 lb · 5×5 · 5\/5\/5\/5\/3/)).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
    expect(statusesOf('Observation')).toEqual({
      'set-0-squat-00': 'final',
      'set-0-squat-01': 'final',
      'set-0-squat-02': 'final',
      'set-0-squat-03': 'final',
      'set-0-squat-04': 'corrected',
    })
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
    })

    // Today plans workout B with the squat held at 45 lb, one failure counted
    await user.click(tabLink('Today'))
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('Failure 1 of 3 before a deload')).toBeDefined()
  })

  it('should leave the record as it was when the server refuses the transaction, say so, and retry the same write', async () => {
    // Arrange — workout A done; the server refuses the next transaction whole
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    const statusesBefore = {
      Procedure: statusesOf('Procedure'),
      ServiceRequest: statusesOf('ServiceRequest'),
      Observation: statusesOf('Observation'),
    }
    server.rejectOnce('Procedure')
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })

    // Act
    await removeLatestWorkout(user)

    // Assert — said plainly above the actions, and nothing of it landed
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(
      'The server refused the change (400 Bad Request: transaction refused), so nothing was changed. Correcting or removing a workout is written as one FHIR transaction, which this server may not accept.'
    )
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Remove' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect({
      Procedure: statusesOf('Procedure'),
      ServiceRequest: statusesOf('ServiceRequest'),
      Observation: statusesOf('Observation'),
    }).toEqual(statusesBefore)
    expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()

    // Act — remove it again
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove' })).toHaveProperty('disabled', false)
    })
    await removeLatestWorkout(user)

    // Assert — the retry sent what the first attempt sent, and it landed
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction', 'transaction'])
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'entered-in-error' })
  })

  it('should fix the sets of a correction the server refused, and save it again as attempted', async () => {
    // Arrange — a correction whose transaction is refused
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    server.rejectOnce('Observation')
    await openWorkoutsTab(user, 'B')
    await user.click(await screen.findByRole('button', { name: 'Correct' }))
    await user.click(screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 5 reps' })).getByRole('button', {
        name: '3',
      })
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('so nothing was changed')
    expect(statusesOf('ServiceRequest')).toMatchObject({ 'sr-squat': 'completed' })

    // Act — the sets are fixed; save again
    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toHaveProperty(
      'disabled',
      true
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(await screen.findByText(/45 lb · 5×5 · 5\/5\/5\/5\/3/)).toBeDefined()
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
    })
  })

  it('should say why the latest workout can no longer be changed once a lift’s weight has changed since', async () => {
    // Arrange — workout A moved the squat to 50 lb; that request has been revoked since
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    const nextSquatRequest = server
      .stored('ServiceRequest', ServiceRequest.Schema)
      .find(({ id }) => id === 'sr-0-squat')
    server.seedResource({ ...nextSquatRequest, status: 'revoked' })
    server.seedResource({ ...nextSquatRequest, id: 'sr-squat-changed', replaces: [] })

    // Act
    await openWorkoutsTab(user, 'B')

    // Assert
    expect(
      await screen.findByText(
        'Squat changed after this workout (the program or a weight), so it can no longer be corrected or removed.'
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })
})

describe('EveryPatientsWorkouts', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should list the workouts with nothing to correct or remove', async () => {
    // Arrange
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act
    mountStrengthApp(server, { route: 'workouts' })

    // Assert
    expect(await screen.findByRole('heading', { name: /^Workout A · / })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })
})
