import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  Load,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { made, squatInKilograms } from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import type { FakeFhirServer } from '../../../../fake-fhir-server.test-helpers.ts'
import {
  decodedOfType,
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  exerciseRequestWireSchema,
  exerciseSetObservationWireSchema,
  loadsByExerciseId,
  mountStrengthApp,
  PATIENT_ID,
  SEEDED_PLAN_DEFINITION_ID,
  seededExerciseRequests,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  submitWorkoutWithSetsNotEntered,
  SUBMITTED_AT,
  tabLink,
  tapEverySet,
  workoutProcedureWireSchema,
} from '../../../../strength-app.test-helpers.ts'
import { workoutDraftKeyOf } from './-workout-draft.ts'

/**
 * The Today tab: a submitted workout written and read back as the next one,
 * driven through the app's router over the in-memory FHIR server (see
 * `strength-app.test-helpers.ts`).
 */

let server: FakeFhirServer

beforeEach(() => {
  server = startStrengthTest()
})

afterEach(endStrengthTest)

describe('TodayTab', { timeout: END_TO_END_TIMEOUT_MILLIS }, () => {
  it('should write a submitted workout as one transaction — the workout, each set and each moved request — and show its outcome', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })

    // Act — every set of squat and bench press, none of barbell row
    await tapEverySet(user, 'Squat', 5)
    await tapEverySet(user, 'Bench Press', 5)
    await submitWorkoutWithSetsNotEntered(user)

    // Assert — the outcome, then the next day once the lifter moves on
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    const batch = server.writes[0]
    const [workoutProcedure] = decodedOfType(batch, 'Procedure', workoutProcedureWireSchema)
    expect(workoutProcedure?.status).toBe('completed')
    expect(
      Option.map(Option.fromNullable(workoutProcedure), (completed) =>
        Option.map(WorkoutProcedure.endOf(completed), DateTime.formatIso)
      )
    ).toEqual(Option.some(Option.some(SUBMITTED_AT)))
    const exerciseSetObservations = decodedOfType(
      batch,
      'Observation',
      exerciseSetObservationWireSchema
    )
    expect(exerciseSetObservations).toHaveLength(10)
    // Each exercise's sets tie on start, so their ids alone order them.
    for (const exerciseId of ['squat', 'bench-press']) {
      const setIds = exerciseSetObservations
        .filter((set) => ExerciseSetObservation.serviceRequestIdOf(set) === `sr-${exerciseId}`)
        .map(({ id }) => id)
      expect(setIds).toHaveLength(5)
      expect(setIds.toSorted()).toEqual(setIds)
      for (const id of setIds) expect(id).toMatch(/^[A-Za-z0-9\-.]{1,64}$/)
    }
    // The two met lifts close and move up; the row, with no set, is not written.
    const writtenExerciseRequests = decodedOfType(
      batch,
      'ServiceRequest',
      exerciseRequestWireSchema
    )
    expect(
      writtenExerciseRequests
        .filter(({ status }) => status === 'completed')
        .map(({ id }) => id)
        .toSorted()
    ).toEqual(['sr-bench-press', 'sr-squat'])
    expect(
      loadsByExerciseId(writtenExerciseRequests.filter(({ status }) => status === 'active'))
    ).toStrictEqual({ squat: 50, 'bench-press': 50 })
    expect(writtenExerciseRequests.some(({ id }) => id === 'sr-barbell-row')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Next workout' }))
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByText('50 lb').closest('p')?.textContent).toBe('50 lb · 5×5')
  })

  it('should write nothing of a refused workout, and write it whole when submitted again', async () => {
    // Arrange — the server refuses the workout for its first set
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation')
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)

    for (const resourceType of ['Procedure', 'Observation']) {
      expect(server.storedIds(resourceType)).toHaveLength(0)
    }
    expect(server.storedIds('ServiceRequest')).toEqual(
      seededExerciseRequests()
        .map(({ id }) => id)
        .toSorted()
    )

    // Act — the same planned workout is still shown; submit it again
    expect(screen.getByRole('heading', { name: 'Workout A' })).toBeDefined()
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(server.storedIds('Observation')).toHaveLength(5)
  })

  it('should resume a refused workout after a reload, and leave one workout on the record', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation', 3)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)

    // Act — the page reloads, and the resumed workout is submitted under new ids
    cleanup()
    mountStrengthApp(server)
    expect(await screen.findByRole('button', { name: 'Squat set 5: 5 of 5 reps' })).toBeDefined()
    await submitWorkoutWithSetsNotEntered(user)

    // Assert — nothing of the first attempt beside it
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(server.storedIds('Observation')).toHaveLength(5)
  })

  it('should go on to the next workout after a reload when the write landed and its answer was lost', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextResponse()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)

    // Act
    cleanup()
    mountStrengthApp(server)

    // Assert — the whole workout is on the record, and its sets are not entered again
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(server.storedIds('Observation')).toHaveLength(5)
  })

  it('should not say the sets are fixed while a first write is under way', async () => {
    // Arrange — the write is held, so the screen stays on the submission
    const user = userEvent.setup()
    seedStartedLifter(server)
    const release = server.holdWrites()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('button', { name: 'Submitting…' })).toBeDefined()
    expect(screen.queryByText(/its sets can’t be changed/)).toBeNull()
    release()
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
  })

  it('should open the sets again after a refusal, which saved nothing', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation')
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)
    expect(screen.queryByText(/may already be saved/)).toBeNull()

    // Act — a rep off the last set, then submitted again
    const lastSquatSet = screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' })
    await waitFor(() => {
      expect(lastSquatSet).toHaveProperty('disabled', false)
    })
    await user.click(lastSquatSet)
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 5 reps' })).getByRole('button', {
        name: '4',
      })
    )
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(
      decodedOfType(server.writes[1], 'Observation', exerciseSetObservationWireSchema).map(
        ExerciseSetObservation.repsOf
      )
    ).toEqual([5, 5, 5, 5, 4])
    expect(server.storedIds('Procedure')).toHaveLength(1)
  })

  it('should keep the sets fixed when a retry of an unanswered workout is refused', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextResponse()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)

    // Act
    server.rejectOnce('Observation')
    await user.click(screen.getByRole('button', { name: 'Submit workout' }))

    // Assert — then the retry under the same ids leaves the one workout
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)
    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Submit workout' }))
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(server.storedIds('Observation')).toHaveLength(5)
  })

  it('should fix the sets of an unanswered write, so its retry writes the same resources', async () => {
    // Arrange — the answer is lost, then the record is read again
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextResponse()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)
    const submitButton = screen.getByRole('button', { name: 'Submit workout' })
    await waitFor(() => {
      expect(submitButton).toHaveProperty('disabled', false)
    })

    expect(screen.getByText(/its sets can’t be changed/)).toBeDefined()

    // Act — a minute later, a tap that would take a rep off the last set, then the retry
    vi.setSystemTime(
      DateTime.toDate(DateTime.add(DateTime.unsafeMake(SUBMITTED_AT), { minutes: 1 }))
    )
    const lastSquatSet = within(screen.getByRole('group', { name: 'Squat sets' })).getByRole(
      'button',
      { name: 'Squat set 5: 5 of 5 reps' }
    )
    expect(lastSquatSet).toHaveProperty('disabled', true)
    await user.click(lastSquatSet)
    await user.click(submitButton)

    // Assert — the retry wrote the first batch again, resource for resource
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.writes[1]).toEqual(server.writes[0])
  })

  it('should keep the sets entered across leaving Today for Workouts and across a reload', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 3)

    // Act — Workouts, then Today again
    await user.click(tabLink('Workouts'))
    await screen.findByText('Ada Lovelace · born 1990-01-01')
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Workout A' })).toBeNull()
    })
    await user.click(tabLink('Today'))

    // Assert
    expect(await screen.findByRole('button', { name: 'Squat set 3: 5 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 4: not done' })).toBeDefined()

    // Act — the page reloads: a new app over the same server and device
    cleanup()
    mountStrengthApp(server)

    // Assert
    expect(await screen.findByRole('button', { name: 'Squat set 3: 5 of 5 reps' })).toBeDefined()
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.storedIds('Observation')).toHaveLength(3)
  })

  it('should not resume the sets entered for a workout that is no longer the one due', async () => {
    // Arrange — sets entered on workout A, then workout A logged elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 2)
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()
    cleanup()
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act
    mountStrengthApp(server)

    // Assert — workout B, with nothing entered
    expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty('disabled', true)
  })

  it('should remove the sets entered once the workout is written, before the record is read again', async () => {
    // Arrange — every read after the write fails, so only the write can remove the draft
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()
    server.failSearches()

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByText(/^Could not load your training: /)).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(keptDraftOf(PATIENT_ID)).toBeNull()
  })

  it('should remove the sets entered once the workout is written, after Today is left mid-write', async () => {
    // Arrange — the write is held while the lifter moves to Workouts
    const user = userEvent.setup()
    seedStartedLifter(server)
    const release = server.holdWrites()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    await screen.findByRole('button', { name: 'Submitting…' })
    await user.click(tabLink('Workouts'))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Submitting…' })).toBeNull()
    })
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()

    // Act
    release()

    // Assert
    expect(await screen.findByText(/^Workout A · /)).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
    expect(keptDraftOf(PATIENT_ID)).toBeNull()
  })

  it('should keep the sets entered when the lifter cancels finishing with sets not entered', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 2)
    const keptDraft = keptDraftOf(PATIENT_ID)
    expect(keptDraft).not.toBeNull()

    // Act — "Submit workout" asks, and the lifter goes back to the sets
    await user.click(screen.getByRole('button', { name: 'Submit workout' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    // Assert — nothing written, the draft as it was, and resumed on a reload
    expect(server.writes).toHaveLength(0)
    expect(keptDraftOf(PATIENT_ID)).toBe(keptDraft)
    cleanup()
    mountStrengthApp(server)
    expect(await screen.findByRole('button', { name: 'Squat set 2: 5 of 5 reps' })).toBeDefined()
  })

  it('should keep the sets entered while a workout confirmed with sets not entered fails to write', async () => {
    // Arrange — the server refuses the workout for its first set
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation')
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert — the draft stays until a retry is written
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(keptDraftOf(PATIENT_ID)).toBeNull()
  })

  it('should keep a set put right from its reps row, and resume none once its last set is made "Not done"', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)

    // Act — the set put right to 3 reps, then the page reloads
    await user.click(screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 1 reps' })).getByRole('button', {
        name: '3',
      })
    )
    cleanup()
    mountStrengthApp(server)

    // Assert
    const setButton = await screen.findByRole('button', { name: 'Squat set 1: 3 of 5 reps' })

    // Act — the only set entered made not done
    await user.click(setButton)
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 1 reps' })).getByRole('button', {
        name: 'Not done',
      })
    )

    cleanup()
    mountStrengthApp(server)

    // Assert
    expect(await screen.findByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
  })

  it('should resume a set entered above plan, write its reps, and count the lift as met', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)

    // Act — the last set made 8 reps, the page reloaded, then the workout submitted
    await user.click(screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' }))
    await user.click(screen.getByRole('button', { name: 'More: up to 10 reps' }))
    await user.click(screen.getByRole('button', { name: '8' }))
    cleanup()
    mountStrengthApp(server)
    expect(
      await screen.findByRole('button', { name: 'Squat set 5: 8 reps, 5 asked for' })
    ).toBeDefined()
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(screen.getByText('45 lb → 50 lb · 5/5/5/5/8')).toBeDefined()
    expect(
      decodedOfType(server.writes[0], 'Observation', exerciseSetObservationWireSchema).map(
        ExerciseSetObservation.repsOf
      )
    ).toEqual([5, 5, 5, 5, 8])
  })

  it('should drop the sets entered once the workout began more than 12 hours ago', async () => {
    // Arrange — sets entered, then the page closed until the next day
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 2)
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()
    cleanup()
    vi.setSystemTime(
      DateTime.toDate(DateTime.add(DateTime.unsafeMake(SUBMITTED_AT), { hours: 13 }))
    )

    // Act
    mountStrengthApp(server)

    // Assert — the same workout A, with nothing entered, and the draft gone
    expect(await screen.findByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty('disabled', true)
    expect(keptDraftOf(PATIENT_ID)).toBeNull()
  })

  it('should remove another lifter’s draft no longer under way, and only that, as Today opens', async () => {
    // Arrange — two other lifters' drafts, and a key that is not a draft's
    const draftStarted = (start: string): string =>
      JSON.stringify({
        workoutEntry: { enteredSetRepsByExerciseRequestId: { 'sr-1': [5] }, start },
        lastEnteredAt: start,
      })
    window.localStorage.setItem(draftKeyOf('past'), draftStarted('2026-09-01T09:00:00Z'))
    window.localStorage.setItem(draftKeyOf('under-way'), draftStarted(SUBMITTED_AT))
    window.localStorage.setItem('another-app.kept', '2026-09-01T09:00:00Z')
    seedStartedLifter(server)

    // Act
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })

    // Assert
    expect(keptDraftOf('past')).toBeNull()
    expect(keptDraftOf('under-way')).not.toBeNull()
    expect(window.localStorage.getItem('another-app.kept')).not.toBeNull()
  })

  it('should take no more sets in a workout left open past 12 hours, and submit it as ended at its last set', async () => {
    // Arrange — two sets an hour apart, then the page left open overnight
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)
    passHours(1)
    await user.click(screen.getByRole('button', { name: 'Squat set 2: not done' }))
    const keptDraft = keptDraftOf(PATIENT_ID)
    passHours(12)

    // Act — a third set the next day
    await user.click(screen.getByRole('button', { name: 'Squat set 3: not done' }))

    // Assert — not entered, and said
    const lateLine = screen.getByRole('alert')
    expect(lateLine.textContent).toMatch(/^You started this workout more than 12 hours ago/)
    expect(document.activeElement).toBe(lateLine)
    expect(screen.getByRole('button', { name: 'Squat set 2: 5 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 3: not done' })).toBeDefined()
    expect(keptDraftOf(PATIENT_ID)).toBe(keptDraft)

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert — one workout of an hour, with the two sets
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(writtenSpans()).toEqual([
      { start: SUBMITTED_AT, end: Option.some(hoursAfterSubmittedAt(1)) },
    ])
    expect(server.storedIds('Observation')).toHaveLength(2)
  })

  it('should start a workout left open past 12 hours again at its next set, once its sets are cleared', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 2)
    passHours(13)
    await user.click(screen.getByRole('button', { name: 'Squat set 3: not done' }))

    // Act
    await user.click(screen.getByRole('button', { name: 'Clear sets' }))

    // Assert
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('form', { name: 'Workout A' }))
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(writtenSpans()).toEqual([
      { start: hoursAfterSubmittedAt(13), end: Option.some(hoursAfterSubmittedAt(13)) },
    ])
    expect(server.storedIds('Observation')).toHaveLength(1)
  })

  it('should end a workout submitted late no earlier than its start, with the clock set back in between', async () => {
    // Arrange — a second set entered an hour before the first, by the clock
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)
    passHours(-1)
    await user.click(screen.getByRole('button', { name: 'Squat set 2: not done' }))
    passHours(14)

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(writtenSpans()).toEqual([{ start: SUBMITTED_AT, end: Option.some(SUBMITTED_AT) }])
  })

  it('should end a workout under way no earlier than its start, with the clock set back since', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)
    passHours(-1)

    // Act
    await submitWorkoutWithSetsNotEntered(user)

    // Assert
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(writtenSpans()).toEqual([{ start: SUBMITTED_AT, end: Option.some(SUBMITTED_AT) }])
  })

  it('should show the sets another tab enters, keep them beside those entered here, and leave open what is open', async () => {
    // Arrange — one set entered here, and "Change weight" open
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)
    await user.click(screen.getByRole('button', { name: 'Change Bench Press weight' }))

    // Act — another tab goes on to the second set
    keepInAnotherTab((kept) => kept.replace('[5,null,', '[5,4,'))

    // Assert
    expect(screen.getByRole('button', { name: 'Squat set 2: 4 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'Change Bench Press weight' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Squat set 3: not done' }))
    expect(keptDraftOf(PATIENT_ID)).toContain('[5,4,5,null,null]')
  })

  it.each([
    { left: 'at once', hours: 0 },
    { left: 'overnight', hours: 13 },
  ])(
    'should go on to the next workout when another tab submits this one $left, and write it once',
    async ({ hours }) => {
      // Arrange — sets entered here, on the record as first read
      const user = userEvent.setup()
      seedStartedLifter(server)
      mountStrengthApp(server)
      await screen.findByRole('heading', { name: 'Workout A' })
      await tapEverySet(user, 'Squat', 5)
      passHours(hours)

      // Act — the other tab's submission lands, and its draft goes
      seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
      removeInAnotherTab()

      // Assert
      expect(await screen.findByRole('heading', { name: 'Workout B' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty(
        'disabled',
        true
      )
      expect(server.writes).toHaveLength(0)
    }
  )

  it('should leave the sets of a workout left open overnight when another tab only clears its draft', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 2)
    passHours(13)
    seedSquatChangedTo(60)

    // Act — the record is read again, as the squat's new weight shows, and still plans this workout
    removeInAnotherTab()
    expect(await screen.findByText('60 lb')).toBeDefined()

    // Assert — still there to submit
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(writtenSpans()).toEqual([{ start: SUBMITTED_AT, end: Option.some(SUBMITTED_AT) }])
    expect(server.storedIds('Observation')).toHaveLength(2)
  })

  it('should take up a weight another tab changed, and its sets, before a set entered here can drop them', async () => {
    // Arrange — one bench press set here; the squat then moved to 60 lb by another tab
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 1)
    seedSquatChangedTo(60)

    // Act — that tab enters a squat set at the new weight
    keepInAnotherTab((kept) =>
      kept.replace(
        '{"sr-bench-press"',
        '{"sr-squat-elsewhere":[5,null,null,null,null],"sr-bench-press"'
      )
    )
    expect(await screen.findByText('60 lb')).toBeDefined()

    // Assert
    expect(screen.getByRole('button', { name: 'Squat set 1: 5 of 5 reps' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Bench Press set 2: not done' }))
    expect(JSON.parse(keptDraftOf(PATIENT_ID) ?? 'null')).toMatchObject({
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: {
          'sr-squat-elsewhere': [5, null, null, null, null],
          'sr-bench-press': [5, 5, null, null, null],
        },
      },
    })
  })

  it('should leave the draft of the next workout, kept by another tab, when a set is entered here', async () => {
    // Arrange — the other tab has gone on to workout B
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    const nextDraftKey = workoutDraftKeyOf({
      patientId: PATIENT_ID,
      plannedWorkoutKey: JSON.stringify([SEEDED_PLAN_URL, 'B', 'workout-1']),
    })
    window.localStorage.setItem(nextDraftKey, 'entered there')

    // Act
    await tapEverySet(user, 'Squat', 1)

    // Assert
    expect(keptDraftOf(PATIENT_ID)).not.toBeNull()
    expect(window.localStorage.getItem(nextDraftKey)).toBe('entered there')
  })

  it('should show the sets submitted while they are written, and another tab’s once they are refused', async () => {
    // Arrange — a submission held, which the server will refuse
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation')
    const release = server.holdWrites()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 1)
    await submitWorkoutWithSetsNotEntered(user)
    await screen.findByRole('button', { name: 'Submitting…' })

    // Act — another tab enters a second set meanwhile
    keepInAnotherTab((kept) => kept.replace('[5,null,', '[5,4,'))
    expect(screen.getByRole('button', { name: 'Squat set 2: not done' })).toBeDefined()
    release()

    // Assert — shown once refused, and kept beside a set entered here
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)
    expect(await screen.findByRole('button', { name: 'Squat set 2: 4 of 5 reps' })).toBeDefined()
    const thirdSet = screen.getByRole('button', { name: 'Squat set 3: not done' })
    await waitFor(() => {
      expect(thirdSet).toHaveProperty('disabled', false)
    })
    await user.click(thirdSet)
    expect(keptDraftOf(PATIENT_ID)).toContain('[5,4,5,null,null]')
  })

  it('should keep the sets of an unanswered write shown when another tab lets the draft go', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextResponse()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)

    // Act
    removeInAnotherTab()

    // Assert — the retry still writes them
    expect(screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' })).toBeDefined()
    const submitButton = screen.getByRole('button', { name: 'Submit workout' })
    await waitFor(() => {
      expect(submitButton).toHaveProperty('disabled', false)
    })
    await user.click(submitButton)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.writes[1]).toEqual(server.writes[0])
  })

  it('should retry an unanswered write with the sets submitted, after another tab has entered none', async () => {
    // Arrange — an unanswered write, then every set made not done by another tab
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextRequest()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)
    keepInAnotherTab((kept) =>
      kept
        .replace('[5,5,5,5,5]', '[null,null,null,null,null]')
        .replace(/"start":"[^"]*"/, '"start":null')
    )

    // Act — the first retry is refused
    server.rejectOnce('Observation')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty(
        'disabled',
        false
      )
    })
    await user.click(screen.getByRole('button', { name: 'Submit workout' }))
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)

    // Assert — the sets submitted are still shown, and can be submitted again
    expect(screen.getByRole('button', { name: 'Squat set 5: 5 of 5 reps' })).toBeDefined()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty(
        'disabled',
        false
      )
    })
    await user.click(screen.getByRole('button', { name: 'Submit workout' }))
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.storedIds('Observation')).toHaveLength(5)
  })

  it('should not read the record for another tab’s change while a write is unanswered, and keep its ids', async () => {
    // Arrange — an unanswered write; any read from here on would fail and close Today
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.loseNextRequest()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/may or may not have been saved/)).not.toHaveLength(0)
    const submitButton = screen.getByRole('button', { name: 'Submit workout' })
    await waitFor(() => {
      expect(submitButton).toHaveProperty('disabled', false)
    })
    const searchCount = server.searches.length
    server.failSearches()

    // Act
    removeInAnotherTab()
    await settle()

    // Assert
    expect(server.searches).toHaveLength(searchCount)
    server.failSearches(() => false)
    await user.click(submitButton)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    expect(server.storedIds('Procedure')).toHaveLength(1)
  })

  it('should write a changed weight as one batch — the request closed and the one in its place — and keep the other lifts’ sets', async () => {
    // Arrange — sets entered for two lifts
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 5)
    await user.click(screen.getByRole('button', { name: 'Squat set 1: not done' }))

    // Act
    await changeWeight(user, 'Squat', '60')

    // Assert — one batch of two requests, read back as the squat's load
    expect(await screen.findByText('60 lb')).toBeDefined()
    expect(server.writes).toHaveLength(1)
    const [batch] = server.writes
    expect(batch).toHaveLength(2)
    const [closed, issued] = decodedOfType(batch, 'ServiceRequest', exerciseRequestWireSchema)
    expect([closed?.id, closed?.status]).toEqual(['sr-squat', 'revoked'])
    expect([issued?.status, issued?.replaces]).toEqual([
      'active',
      [expect.objectContaining({ reference: 'ServiceRequest/sr-squat' })],
    ])
    expect(loadsByExerciseId(activeExerciseRequests())).toStrictEqual({
      squat: 60,
      'bench-press': 45,
      'barbell-row': 65,
      'overhead-press': 45,
      deadlift: 95,
    })
    // The bench press keeps its sets; the squat's set was at 45 lb and is gone.
    expect(screen.getByRole('button', { name: 'Bench Press set 5: 5 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()

    // The workout is then performed against the request issued.
    await tapEverySet(user, 'Squat', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findByRole('heading', { name: 'Workout A done' })).toBeDefined()
    const squatSets = decodedOfType(
      server.writes[1],
      'Observation',
      exerciseSetObservationWireSchema
    ).filter((set) => ExerciseSetObservation.serviceRequestIdOf(set) === issued?.id)
    expect(squatSets).toHaveLength(5)
    expect(loadsByExerciseId(activeExerciseRequests())).toMatchObject({ squat: 65 })
  })

  it('should keep the other lifts’ sets as the draft across a changed weight and a reload, and not the changed lift’s', async () => {
    // Arrange — sets entered for two lifts, then the squat's weight changed
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 2)
    await tapEverySet(user, 'Squat', 1)
    await changeWeight(user, 'Squat', '60')
    await screen.findByText('60 lb')

    // Act — the page reloads: a new app over the same server and device
    cleanup()
    mountStrengthApp(server)

    // Assert — the same workout A, the bench press's sets resumed, the squat's gone
    expect(
      await screen.findByRole('button', { name: 'Bench Press set 2: 5 of 5 reps' })
    ).toBeDefined()
    expect(screen.getByText('60 lb')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 1: not done' })).toBeDefined()
    await tapEverySet(user, 'Squat', 1)
    const kept: unknown = JSON.parse(keptDraftOf(PATIENT_ID) ?? 'null')
    expect(kept).toMatchObject({
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: {
          'sr-bench-press': [5, 5, null, null, null],
          [Option.getOrThrow(activeRequestIdOf('squat'))]: [5, null, null, null, null],
        },
      },
    })
    expect(kept).not.toHaveProperty([
      'workoutEntry',
      'enteredSetRepsByExerciseRequestId',
      'sr-squat',
    ])
  })

  it('should disable "Submit workout" while a change of weight is written, without saying it is submitting', async () => {
    // Arrange — the write is held
    const user = userEvent.setup()
    seedStartedLifter(server)
    const release = server.holdWrites()
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 1)

    // Act
    await changeWeight(user, 'Squat', '60')

    // Assert
    const submitButton = screen.getByRole('button', { name: 'Submit workout' })
    expect(submitButton).toHaveProperty('disabled', true)
    expect(screen.queryByRole('button', { name: 'Submitting…' })).toBeNull()
    release()
    expect(await screen.findByText('60 lb')).toBeDefined()
  })

  it('should show the refusal and its restart once a written change of weight is read back as two requests for the lift', async () => {
    // Arrange — Today open here, then another device changes the squat to 50 lb
    const user = userEvent.setup()
    seedStartedLifter(server)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    seedSquatChangedTo(50)

    // Act — this device, still on the record it read, changes the squat to 60 lb
    await changeWeight(user, 'Squat', '60')

    // Assert — the record has two active squat requests: its refusal and restart, not the old workout
    expect(
      await screen.findAllByText(/needs exactly one active ExerciseRequest per exercise/)
    ).not.toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Start program' })).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Workout A' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Submit workout' })).toBeNull()
  })

  it('should hold a one-lift program’s failed change of weight open for its retry when the record reads as no program', async () => {
    // Arrange — a program of one lift; the batch's closed request lands and the one issued is refused
    const user = userEvent.setup()
    server.seedResource(squatInKilograms)
    for (const exerciseRequest of made(
      ExerciseRequest.makeForEachExercise({
        subject: IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: PATIENT_ID }),
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 20, unit: 'kg' })) },
        mintServiceRequestId: (exerciseId) => `sr-kg-${exerciseId}`,
        authoredOn: DateTime.unsafeMake('2026-09-01T09:00:00Z'),
      })
    ))
      server.seedResource(exerciseRequest)
    server.rejectOnce('ServiceRequest', 1)
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })

    // Act
    await user.click(screen.getByRole('button', { name: 'Change Squat weight' }))
    const field = screen.getByRole('textbox', { name: 'Squat weight (kg)' })
    await user.clear(field)
    await user.type(field, '25')
    const editor = screen.getByRole('group', { name: 'Change Squat weight' })
    await user.click(within(editor).getByRole('button', { name: 'Save' }))

    // Assert — no active request is left, yet the change waits for its retry, not a new program
    expect(await screen.findAllByText(/1 of 2 batch entries were rejected/)).not.toHaveLength(0)
    expect(activeExerciseRequests()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Start program' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Workout A' })).toBeDefined()
    expect(editor.textContent).toContain('Save it again to finish')
    const saveButton = within(editor).getByRole('button', { name: 'Save' })
    await waitFor(() => {
      expect(saveButton).toHaveProperty('disabled', false)
    })

    // Act — the retry
    await user.click(saveButton)

    // Assert — the same batch again, and the program back at 25 kg
    expect(await screen.findByText('25 kg')).toBeDefined()
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(loadsByExerciseId(activeExerciseRequests())).toStrictEqual({ squat: 25 })
  })

  it('should say why a changed weight failed, not why the workout refused before it did', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('Observation')
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await tapEverySet(user, 'Bench Press', 5)
    await submitWorkoutWithSetsNotEntered(user)
    expect(await screen.findAllByText(/so this attempt saved nothing/)).not.toHaveLength(0)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Change Squat weight' })).toHaveProperty(
        'disabled',
        false
      )
    })

    // Act
    server.rejectOnce('ServiceRequest')
    await changeWeight(user, 'Squat', '60')

    // Assert
    expect(await screen.findAllByText(/1 of 2 batch entries were rejected/)).not.toHaveLength(0)
    expect(screen.queryByText(/so this attempt saved nothing/)).toBeNull()
  })

  it('should fix a changed weight whose write failed, so its retry writes the same two requests', async () => {
    // Arrange — the batch's first request, the one closed, is refused: the one issued lands
    const user = userEvent.setup()
    seedStartedLifter(server)
    server.rejectOnce('ServiceRequest')
    mountStrengthApp(server)
    await screen.findByRole('heading', { name: 'Workout A' })
    await user.click(screen.getByRole('button', { name: 'Bench Press set 1: not done' }))
    await changeWeight(user, 'Squat', '60')
    expect(await screen.findAllByText(/1 of 2 batch entries were rejected/)).not.toHaveLength(0)
    const editor = screen.getByRole('group', { name: 'Change Squat weight' })
    const saveButton = within(editor).getByRole('button', { name: 'Save' })
    await waitFor(() => {
      expect(saveButton).toHaveProperty('disabled', false)
    })

    // Assert — the workout it was made on is still shown, the change neither editable nor cancellable
    expect(screen.getByRole('button', { name: 'Bench Press set 1: 5 of 5 reps' })).toBeDefined()
    expect(screen.getAllByText('45 lb')).toHaveLength(2)
    expect(editor.textContent).toContain('Part of this change may already be saved')
    expect(screen.getByRole('textbox', { name: 'Squat weight (lb)' })).toHaveProperty(
      'disabled',
      true
    )
    expect(within(editor).getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Submit workout' })).toHaveProperty('disabled', true)

    // Act
    await user.click(saveButton)

    // Assert — the same batch again, leaving one active squat request, at 60 lb
    expect(await screen.findByText('60 lb')).toBeDefined()
    expect(server.writes).toHaveLength(2)
    expect(server.writes[1]).toEqual(server.writes[0])
    expect(loadsByExerciseId(activeExerciseRequests())).toMatchObject({ squat: 60 })
    expect(activeExerciseRequests()).toHaveLength(5)
    expect(screen.getByRole('button', { name: 'Bench Press set 1: 5 of 5 reps' })).toBeDefined()
  })
})

// Helpers

/** The instant `hours` after {@link SUBMITTED_AT}, which every test starts at. */
const hoursAfterSubmittedAt = (hours: number): string =>
  DateTime.formatIso(DateTime.add(DateTime.unsafeMake(SUBMITTED_AT), { hours }))

/** When each workout in the first write started and ended. */
const writtenSpans = (): readonly {
  readonly start: string
  readonly end: Option.Option<string>
}[] =>
  decodedOfType(server.writes[0], 'Procedure', workoutProcedureWireSchema).map(
    (workoutProcedure) => ({
      start: DateTime.formatIso(WorkoutProcedure.startOf(workoutProcedure)),
      end: Option.map(WorkoutProcedure.endOf(workoutProcedure), DateTime.formatIso),
    })
  )

/** Let `hours` pass on the app's clock. */
const passHours = (hours: number): void => {
  vi.setSystemTime(Date.now() + hours * 60 * 60 * 1000)
}

/** The url of the seeded program. */
const SEEDED_PLAN_URL = StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID).url

/** Where the lifter `patientId`'s draft of the first workout of the seeded program is kept. */
const draftKeyOf = (patientId: string): string =>
  workoutDraftKeyOf({ patientId, plannedWorkoutKey: JSON.stringify([SEEDED_PLAN_URL, 'A', null]) })

/** What is kept as that draft. */
const keptDraftOf = (patientId: string): string | null =>
  window.localStorage.getItem(draftKeyOf(patientId))

/** The lifter's draft changed by another tab: storage holds `newValue`, then this tab is told. */
const changeDraftInAnotherTab = (newValue: string | null): void => {
  const key = draftKeyOf(PATIENT_ID)
  const oldValue = window.localStorage.getItem(key)
  if (newValue === oldValue) throw new Error('the other tab changed nothing')
  if (newValue === null) window.localStorage.removeItem(key)
  else window.localStorage.setItem(key, newValue)
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }))
  })
}
/** Give a read that was set off the time to be made. */
const settle = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

const keepInAnotherTab = (edit: (kept: string) => string): void => {
  changeDraftInAnotherTab(edit(keptDraftOf(PATIENT_ID) ?? ''))
}
const removeInAnotherTab = (): void => {
  changeDraftInAnotherTab(null)
}

/** Put on the record another device's or tab's change of the squat to `value` lb, as request `sr-squat-elsewhere`. */
const seedSquatChangedTo = (value: number): void => {
  const [squat] = made(
    PlannedWorkout.make({
      trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID),
      exerciseRequests: seededExerciseRequests(),
      workoutProcedures: [],
      exerciseSetObservations: [],
    })
  ).plannedWorkoutExercises
  if (squat === undefined) throw new Error('no squat planned')
  const { current, next } = made(
    ExerciseRequest.changeLoad({
      exerciseRequest: squat.exerciseRequest,
      progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
        squat.trainingPlanDefinitionExercise
      ),
      load: made(Load.withValue(ExerciseRequest.loadOf(squat.exerciseRequest), value)),
      nextServiceRequestId: 'sr-squat-elsewhere',
      authoredOn: DateTime.unsafeMake(SUBMITTED_AT),
    })
  )
  server.seedResource(current)
  server.seedResource(next)
}

/** The lifter's active `ExerciseRequest`s, as the server holds them. */
const activeExerciseRequests = (): readonly ExerciseRequest.Type[] =>
  server
    .stored('ServiceRequest', exerciseRequestWireSchema)
    .filter(({ status }) => status === 'active')

/** The id of the active `ExerciseRequest` for the exercise `exerciseId`, as the server holds it. */
const activeRequestIdOf = (exerciseId: string): Option.Option<string> =>
  Option.fromNullable(
    activeExerciseRequests().find(
      (exerciseRequest) =>
        ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === exerciseId
    )?.id
  )

/** Open the named exercise's "Change weight", enter `weight` and save it. */
const changeWeight = async (
  user: ReturnType<typeof userEvent.setup>,
  exerciseName: string,
  weight: string
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: `Change ${exerciseName} weight` }))
  const field = screen.getByRole('textbox', { name: `${exerciseName} weight (lb)` })
  await user.clear(field)
  await user.type(field, weight)
  await user.click(
    within(screen.getByRole('group', { name: `Change ${exerciseName} weight` })).getByRole(
      'button',
      { name: 'Save' }
    )
  )
}
