import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation, Procedure, ServiceRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { ExerciseRequest, StrongLifts5x5 } from '@wildflowerhealthio/strength-core'
import {
  editedInPlace,
  type InPlaceEdit,
  made,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'

import {
  type FakeFhirServer,
  idsOf,
  resourceTypeOfQuery,
  searchParamsOf,
} from '../../../../fake-fhir-server.test-helpers.ts'
import {
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  mountStrengthApp,
  PATIENT_ID,
  SEEDED_PLAN_DEFINITION_ID,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  strengthCategoryWire,
  SUBJECT,
  tabLink,
} from '../../../../strength-app.test-helpers.ts'

/**
 * The Workouts tab: completed workouts read and listed, and the latest one
 * corrected or removed, driven through the app's router over the in-memory
 * FHIR server (see `strength-app.test-helpers.ts`).
 *
 * The tab shows a cached read, so most of what can go wrong is another
 * device changing the record under it. Two tables say what the tab must
 * show in each case and which test (by the start of its title, "should …")
 * holds it. A cell with no test says so.
 *
 * ## What another device did since this tab last read
 *
 * Columns: a correction is open and Save is tapped; "Remove workout" is
 * confirmed in the question; the tab sits idle and "Correct" or "Remove" is
 * tapped (which reads the record afresh).
 *
 * | Other device           | Save                                   | Remove workout                          | Idle, then a tap                        |
 * | ---------------------- | -------------------------------------- | --------------------------------------- | --------------------------------------- |
 * | nothing                | saved: "correct a set of the latest…"  | removed: "remove the latest workout…"   | listed: "offer Correct and Remove…"     |
 * | submitted a workout    | refused, later workout: "refuse the    | refused, said above the newer one:      | newer workout on top, question gone:    |
 * |                        | first Save… another workout…"          | "refuse the first Remove… another…"     | "show the record as it is now…"         |
 * | changed a weight       | refused, names the lift: "refuse the   | refused, line names the lift: "refuse   | line names the lift, no question: "say  |
 * |                        | first Save… weight was changed…"       | the first Remove… weight…"              | a lift changed, with no question…"      |
 * | corrected this workout | refused once, recorded sets shown at   | removed as the record holds it: "remove | recorded sets shown: "show the sets as  |
 * |                        | lifts not touched, then saved: "refuse | the workout as the record holds it      | corrected elsewhere when Correct…"      |
 * |                        | a Save over sets corrected elsewhere…" | when confirmed…"                        |                                         |
 * | removed this workout   | refused, not on record: "say a workout | said above the lists: "say a confirmed  | workout gone, no question: "show the    |
 * |                        | removed elsewhere is no longer…"       | removal changed nothing when the        | workout gone, with no question…"        |
 * |                        |                                        | workout was removed elsewhere…"         |                                         |
 * | switched program       | refused, program changed: "say the     | said above the lists, or above the      | listed with neither action: "list the   |
 * |                        | program was changed, where the         | other program's latest: "say the        | workout with neither action…"           |
 * |                        | decisions…"                            | program was changed when a removal…"    |                                         |
 * |                        |                                        | and "…not that a later workout…"        |                                         |
 * | edited the program in  | refused once, decisions shown by the   | removed: "remove the workout when the   | next loads by the rule as it is,        |
 * | place, work kept       | rule as it is, then saved: "refuse a   | program was edited elsewhere in a way   | marked: "show the next loads by the     |
 * |                        | Save whose decisions were shown by…"   | that leaves every lift its work"        | rule as edited elsewhere…"              |
 * | edited so the workout  | refused, program edited, sets kept:    | line under the workout, still listed:   | line under the workout, no question:    |
 * | no longer matches      | "say the program was edited, where the | "say the program was edited, not that   | "say the program was edited, with no    |
 * | (day relabelled; lift  | decisions would be… (×2)"              | the workout is gone… (×2)"              | question left open… (×2)"; and a tab    |
 * | dropped)               |                                        |                                         | opened after it: "…before the tab       |
 * |                        |                                        |                                         | opened (×2)"                            |
 *
 * Also: the history not wholly read ("not offer Correct or Remove, and say
 * why…", "say the history could not be wholly read, where the decisions…",
 * "say a confirmed removal changed nothing when the history then could
 * not…"), and a correction never shown older sets than the record holds
 * ("keep showing the sets the record holds… (×2)").
 *
 * ## How the attempt itself ended
 *
 * | Outcome                 | Correction open                          | Removal confirmed                          |
 * | ----------------------- | ---------------------------------------- | ------------------------------------------ |
 * | answered, written       | form closes: "correct a set…"            | workout gone: "remove the latest workout…" |
 * | server refused          | above the actions, sets open: "leave a   | above the actions: "leave the record as    |
 * |                         | refused correction’s sets open…"         | it was when the server refuses…"           |
 * | no answer, landed       | banner and fixed sets, same record when  | workout gone, no error: "show the workout  |
 * |                         | saved again: "say a correction may or    | gone, with no error…"                      |
 * |                         | may not have been saved…"                |                                            |
 * | no answer, not landed   | no test: the same banner and fixed sets  | above the actions: "say a removal may or   |
 * |                         | as when it landed                        | may not have landed…"                      |
 * | no answer, then the     | form and entries kept: "keep an open     | no test: the same banner over the workouts |
 * | read after it fails     | correction, with what was entered…"      | last read                                  |
 * | read before it fails    | above the actions, nothing written:      | above the actions, nothing written: "write |
 * |                         | "write nothing… before a Save fails"     | nothing… before a confirmed removal fails" |
 * | no answer, then a retry | sets stay fixed: "keep a correction’s    | not applicable: a removal fixes nothing    |
 * | whose read fails        | sets fixed, and its may-already-…"       |                                            |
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

/** Open the fifth squat set's reps choices in an open correction and choose `reps`. */
const chooseSquatSet5Reps = async (
  user: ReturnType<typeof userEvent.setup>,
  reps: string
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: /^Squat set 5: / }))
  await user.click(
    within(screen.getByRole('group', { name: 'Squat set 5 reps' })).getByRole('button', {
      name: reps,
    })
  )
}

/**
 * "Remove": the dialog that asks first, once the read of the record it
 * starts has landed and "Remove workout" can be tapped.
 */
const openRemoveDialog = async (user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> => {
  await user.click(await screen.findByRole('button', { name: 'Remove' }))
  const dialog = screen.getByRole('dialog', { name: 'Remove Workout?' })
  await waitFor(() => {
    expect(within(dialog).getByRole('button', { name: 'Remove workout' })).toHaveProperty(
      'disabled',
      false
    )
  })
  return dialog
}

/** "Remove", then "Remove workout" in the dialog that asks first. */
const removeLatestWorkout = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  const dialog = await openRemoveDialog(user)
  await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))
}

/** "Correct": the workout's sets, once the read of the record it starts has landed. */
const openCorrection = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await user.click(await screen.findByRole('button', { name: 'Correct' }))
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
  })
}

/** What a change says when the record could not be read before it. */
const RECORD_NOT_READ =
  'Nothing was changed: your record could not be read from the server just now, and a workout is only changed over the record as it stands. Try again.'

const NO_ANSWER =
  'The server gave no answer, so this workout may or may not have been saved. Your record has been read again.'

const HISTORY_NOT_WHOLLY_READ =
  'Part of your workout history could not be read, so the latest workout can’t be corrected or removed: a later workout, or one of its sets, may be among what is left out.'

const PROGRAM_CHANGED =
  'Your program was changed on another device, so this workout can no longer be corrected or removed here.'

/** Workout A taken off the record from another device: its `Procedure` withdrawn. */
const removeWorkoutElsewhere = (): void => {
  const workout = server.stored('Procedure', Procedure.Schema).find(({ id }) => id === 'workout-0')
  server.seedResource({ ...workout, status: 'entered-in-error' })
}

/** A lifting `Procedure` that is no workout, written from another device: the history is then not wholly read. */
const writeUnreadableWorkoutElsewhere = (): void => {
  server.seedWire({
    resourceType: 'Procedure',
    id: 'workout-unreadable',
    status: 'completed',
    category: strengthCategoryWire,
    subject: SUBJECT,
  })
}

/** Another program, stored as `pd-other`, which the lifter may be switched to. */
const otherProgram = StrongLifts5x5.trainingPlanDefinition('pd-other')

/**
 * The lifter switched to {@link otherProgram} from another device: every
 * active request revoked, and one started per lift of the other program, as
 * `sr-other-<exercise id>`.
 */
const switchProgramElsewhere = (): void => {
  for (const serviceRequest of server.stored('ServiceRequest', ServiceRequest.Schema)) {
    if (serviceRequest.status === 'active')
      server.seedResource({ ...serviceRequest, status: 'revoked' })
  }
  server.seedResource(otherProgram)
  const started = made(
    ExerciseRequest.makeForEachExercise({
      subject: IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: PATIENT_ID }),
      trainingPlanDefinition: otherProgram,
      startingLoads: StrongLifts5x5.STARTING_LOADS,
      mintServiceRequestId: (exerciseId) => `sr-other-${exerciseId}`,
      authoredOn: DateTime.unsafeMake('2026-09-20T09:00:00Z'),
    })
  )
  for (const exerciseRequest of started) server.seedResource(exerciseRequest)
}

/** The program edited in place from another device: the seeded program rewritten under its id as `edit` leaves it. */
const editProgramElsewhere = (edit: InPlaceEdit): void => {
  server.seedResource(
    editedInPlace(StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID), edit)
  )
}

/** Day A of the program relabelled: workout A's day is no longer in it. */
const relabelDayA: InPlaceEdit = { dayLabelOf: (label) => (label === 'A' ? 'Push' : label) }

/** The barbell row, which workout A carried out, dropped from the program. */
const dropBarbellRow: InPlaceEdit = { keepsExercise: (exerciseId) => exerciseId !== 'barbell-row' }

/** The squat's increment made 10 lb: every lift still asks the work it asked. */
const squatIncrementTen: InPlaceEdit = {
  incrementOf: (exerciseId, increment) => (exerciseId === 'squat' ? 10 : increment),
}

const PROGRAM_EDITED_PAST_WORKOUT =
  'Your program was edited after this workout and no longer has its day or one of its lifts, so the workout can no longer be corrected or removed here.'

/**
 * Workout A's fifth squat set corrected to two reps from another device, as
 * a correction writes it: the set `corrected`, the squat held after all.
 */
const correctSquatSet5Elsewhere = (): void => {
  const fifthSet = server
    .stored('Observation', Observation.Schema)
    .find(({ id }) => id === 'set-0-squat-04')
  server.seedResource({ ...fifthSet, status: 'corrected', valueInteger: 2 })
  const serviceRequests = server.stored('ServiceRequest', ServiceRequest.Schema)
  server.seedResource({ ...serviceRequests.find(({ id }) => id === 'sr-squat'), status: 'active' })
  server.seedResource({
    ...serviceRequests.find(({ id }) => id === 'sr-0-squat'),
    status: 'entered-in-error',
  })
}

/** The lift of a workout in the history whose row shows `loadAndReps`, e.g. `"45 lb 5/5/5/5/4"`, once there is one. */
const findLiftShowing = (loadAndReps: string): Promise<HTMLElement> =>
  screen.findByText(
    (_, element) => element?.tagName === 'LI' && element.textContent.includes(loadAndReps)
  )

/** The reps the server holds for a set. */
const storedRepsOf = (observationId: string): number | null | undefined =>
  server.stored('Observation', Observation.Schema).find(({ id }) => id === observationId)
    ?.valueInteger

/** A workout the lifter did under {@link otherProgram} before workout A, as `workout-old`. */
const seedOlderWorkoutUnderOtherProgram = (): void => {
  const workout = server.stored('Procedure', Procedure.Schema).find(({ id }) => id === 'workout-0')
  server.seedResource({
    ...workout,
    id: 'workout-old',
    instantiatesCanonical: [otherProgram.url],
    basedOn: [{ reference: 'ServiceRequest/sr-other-squat' }],
    performedPeriod: { start: '2026-08-01T17:30:00.000Z', end: '2026-08-01T18:30:00.000Z' },
  })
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
    const dialog = await openRemoveDialog(user)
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

  it('should count a heart rate measured in a workout as no unreadable set, and take it off the record with the workout', async () => {
    // Arrange — a heart rate as WatchLifts stores one, part of workout A
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    server.seedWire({
      resourceType: 'Observation',
      id: 'wl-0123456789abcdef-0-hr-000',
      status: 'final',
      code: { coding: [{ system: 'http://loinc.org', code: '8867-4', display: 'Heart rate' }] },
      subject: SUBJECT,
      partOf: [{ reference: 'Procedure/workout-0' }],
      effectivePeriod: { start: '2026-09-02T17:32:00Z', end: '2026-09-02T17:32:30Z' },
      valueSampledData: {
        origin: {
          value: 0,
          unit: 'beats/minute',
          system: 'http://unitsofmeasure.org',
          code: '/min',
        },
        period: 5000,
        dimensions: 1,
        data: '96 104 E 118 127 131',
      },
    })
    await openWorkoutsTab(user, 'B')
    expect(screen.queryByText(/could not be read/)).toBeNull()

    // Act
    const dialog = await openRemoveDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(statusesOf('Observation')).toMatchObject({
      'wl-0123456789abcdef-0-hr-000': 'entered-in-error',
    })
  })

  it('should correct a set of the latest workout, showing the decision it changes before saving', async () => {
    // Arrange — workout A done, the squat met and moved up to 50 lb
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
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
    expect(await findLiftShowing('45 lb 5/5/5/5/3')).toBeDefined()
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

  it('should list a set recorded above plan as met, and leave it as recorded when another set is corrected', async () => {
    // Arrange — workout A done, the first squat set for 8 reps
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [8, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    expect(await findLiftShowing('45 lb 8/5/5/5/5')).toBeDefined()
    expect(screen.getAllByText('Met').length).toBeGreaterThan(0)

    // Act — the fifth set made 7 reps too
    await openCorrection(user)
    expect(screen.getByRole('button', { name: 'Squat set 1: 8 reps, 5 asked for' })).toBeDefined()
    await user.click(screen.getByRole('button', { name: /^Squat set 5: / }))
    await user.click(screen.getByRole('button', { name: 'More: up to 10 reps' }))
    await user.click(screen.getByRole('button', { name: '7' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — only the fifth set changed, and the squat's next load stands
    expect(await findLiftShowing('45 lb 8/5/5/5/7')).toBeDefined()
    expect(storedRepsOf('set-0-squat-00')).toBe(8)
    expect(statusesOf('Observation')).toMatchObject({
      'set-0-squat-00': 'final',
      'set-0-squat-04': 'corrected',
    })
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'completed',
      'sr-0-squat': 'active',
    })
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
      'The server refused this (400 Bad Request: transaction refused), so this attempt saved nothing. A workout is written as one FHIR transaction, which this server may not accept.'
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

  it('should leave a refused correction’s sets open to change, and save what is then entered', async () => {
    // Arrange — a correction whose transaction is refused whole
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    server.rejectOnce('Observation')
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'so this attempt saved nothing'
    )
    expect(statusesOf('ServiceRequest')).toMatchObject({ 'sr-squat': 'completed' })

    // Act — nothing was written, so the set can still be put right; save again
    expect(screen.queryByText(/its sets can’t be changed/)).toBeNull()
    await chooseSquatSet5Reps(user, '4')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(await findLiftShowing('45 lb 5/5/5/5/4')).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction', 'transaction'])
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
    })
  })

  it('should refuse the first Save, writing nothing, when another workout was submitted elsewhere while the correction sat open', async () => {
    // Arrange — a correction open on workout A over the record as cached;
    // workout B is then submitted from another device against the request A issued
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act — Save reads the record afresh before it judges and writes
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — refused for the workout started since; nothing was sent
    expect(
      await screen.findByText(
        'A later workout has started, so this one can no longer be corrected or removed.'
      )
    ).toBeDefined()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
    })
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'completed',
      'sr-0-squat': 'completed',
      'sr-1-squat': 'active',
    })
  })

  it('should refuse the first Save, writing nothing, when the lift’s weight was changed elsewhere while the correction sat open', async () => {
    // Arrange — a correction open on workout A over the record as cached; the
    // request A issued is then revoked for another weight from another device
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    const nextSquatRequest = server
      .stored('ServiceRequest', ServiceRequest.Schema)
      .find(({ id }) => id === 'sr-0-squat')
    server.seedResource({ ...nextSquatRequest, status: 'revoked' })
    server.seedResource({ ...nextSquatRequest, id: 'sr-squat-changed', replaces: [] })

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(
      await screen.findByText(
        'Squat changed after this workout (the program or a weight), so it can no longer be corrected or removed.'
      )
    ).toBeDefined()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
    })
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'completed',
      'sr-0-squat': 'revoked',
      'sr-squat-changed': 'active',
    })
  })

  it('should show the record as it is now when Remove is tapped on a tab left open, the workout submitted elsewhere on top', async () => {
    // Arrange — the tab shows workout A as latest; workout B is then submitted elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act — "Remove" reads the record afresh
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    // Assert — workout B is listed, the question about workout A is gone, nothing was written
    expect(await screen.findByRole('heading', { name: /^Workout B · / })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.writeTypes).toEqual([])
  })

  it('should refuse the first Remove, writing nothing, when another workout was submitted elsewhere while the question was open', async () => {
    // Arrange — the question about workout A is open over a record just read;
    // workout B is then submitted from another device
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act — "Remove workout" reads the record afresh before it judges and writes
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — said above the actions of what is now the latest workout; both workouts intact
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nothing was changed. A later workout has started, so this one can no longer be corrected or removed.'
    )
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed', 'workout-1': 'completed' })
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'completed',
      'sr-0-squat': 'completed',
      'sr-1-squat': 'active',
    })
  })

  it('should refuse the first Remove, writing nothing, when the lift’s weight was changed elsewhere while the question was open', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    const nextSquatRequest = server
      .stored('ServiceRequest', ServiceRequest.Schema)
      .find(({ id }) => id === 'sr-0-squat')
    server.seedResource({ ...nextSquatRequest, status: 'revoked' })
    server.seedResource({ ...nextSquatRequest, id: 'sr-squat-changed', replaces: [] })

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — the line in place of the actions says why, and nothing was sent
    expect(
      await screen.findByText(
        'Squat changed after this workout (the program or a weight), so it can no longer be corrected or removed.'
      )
    ).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
  })

  it('should remove the workout as the record holds it when confirmed, a set written elsewhere since the question opened included', async () => {
    // Arrange — the question counts workout A's five sets; a sixth is then written elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    expect(within(dialog).getByRole('paragraph').textContent).toContain('and its 5 sets come off')
    const fifthSet = server
      .stored('Observation', Observation.Schema)
      .find(({ id }) => id === 'set-0-squat-04')
    server.seedResource({ ...fifthSet, id: 'set-0-squat-05' })

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — every set is withdrawn, the one the page never showed too
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    expect(idsOf(server.writes[0])).toContain('set-0-squat-05')
    expect(statusesOf('Observation')).toMatchObject({
      'set-0-squat-04': 'entered-in-error',
      'set-0-squat-05': 'entered-in-error',
    })
  })

  it('should say a correction may or may not have been saved when no answer came, fix its sets, and end in the same record when saved again', async () => {
    // Arrange — the server applies the correction, and its answer is lost
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    server.loseNextResponse()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — said above the actions, the form saying the same, the sets fixed
    expect((await screen.findByRole('alert')).textContent).toContain(NO_ANSWER)
    expect(
      await screen.findByText(
        'The server gave no answer, so this correction may already be saved and its sets can’t be changed. Save it again to make sure.'
      )
    ).toBeDefined()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toHaveProperty(
      'disabled',
      true
    )
    const recordAfterLostAnswer = {
      ServiceRequest: statusesOf('ServiceRequest'),
      Observation: statusesOf('Observation'),
    }
    expect(recordAfterLostAnswer.ServiceRequest).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
    })

    // Act — save it again
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — the record is as the lost write left it
    expect(await findLiftShowing('45 lb 5/5/5/5/3')).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction', 'transaction'])
    expect({
      ServiceRequest: statusesOf('ServiceRequest'),
      Observation: statusesOf('Observation'),
    }).toEqual(recordAfterLostAnswer)
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
  })

  it('should show the workout gone, with no error, when a removal landed and its answer was lost', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })
    server.loseNextResponse()

    // Act
    await removeLatestWorkout(user)

    // Assert — the record read again no longer holds it
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'entered-in-error' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('should say the training record could not be read, above the history, when that is why nothing can be changed', async () => {
    // Arrange — the active requests, which name the program, cannot be read
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    server.failSearches(
      (query) =>
        resourceTypeOfQuery(query) === 'ServiceRequest' && searchParamsOf(query).has('status')
    )

    // Act
    mountStrengthApp(server, { route: `patients/${PATIENT_ID}/workouts` })

    // Assert
    const failure = await screen.findByText(/^Could not load your training: /)
    const workout = screen.getByRole('heading', { name: /^Workout A · / })
    expect(failure.compareDocumentPosition(workout) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()
  })

  it('should keep an open correction, with what was entered, when the record cannot be read again after a write with no answer', async () => {
    // Arrange — the answer is lost, and every read after the write fails
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    server.loseNextResponse()
    server.failSearchesAfterNextWrite()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(await screen.findByText(/^Could not load your training: /)).toBeDefined()
    expect(screen.getByText(/^Could not load your workout history: /)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toBeDefined()
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) =>
          alert.textContent.includes(
            'The server gave no answer, so this workout may or may not have been saved'
          )
        )
    ).toBe(true)
    expect(server.writeTypes).toEqual(['transaction'])
  })

  it('should write nothing, and say the record could not be read, when the read before a Save fails', async () => {
    // Arrange — a correction open; every read from now on fails
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    server.failSearches()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — the correction stays open with what was entered, and nothing was sent
    expect(await screen.findByText(/^Could not load your workout history: /)).toBeDefined()
    expect(screen.getByRole('alert').textContent).toContain(RECORD_NOT_READ)
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toBeDefined()
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('ServiceRequest')).toMatchObject({ 'sr-squat': 'completed' })
  })

  it('should not offer Correct or Remove, and say why, when part of the workout history could not be read', async () => {
    // Arrange — workout A, and a lifting Procedure that is no workout: a later
    // workout may be what did not decode
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    server.seedWire({
      resourceType: 'Procedure',
      id: 'workout-unreadable',
      status: 'completed',
      category: strengthCategoryWire,
      subject: SUBJECT,
    })

    // Act
    await openWorkoutsTab(user, 'B')

    // Assert
    expect(
      await screen.findByText(
        'Part of your workout history could not be read, so the latest workout can’t be corrected or removed: a later workout, or one of its sets, may be among what is left out.'
      )
    ).toBeDefined()
    expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('should say a workout removed elsewhere is no longer on the record, where the decisions would be, when a correction of it is saved', async () => {
    // Arrange — a correction open on workout A, which is then removed from another device
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    removeWorkoutElsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(
      'This workout is no longer on your record.'
    )
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
    })
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(server.writeTypes).toEqual([])
  })

  it('should say the history could not be wholly read, where the decisions would be, when a correction is saved over one that then is not', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    writeUnreadableWorkoutElsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(HISTORY_NOT_WHOLLY_READ)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(server.writeTypes).toEqual([])
  })

  it('should say the program was changed, where the decisions would be, when a correction is saved after a switch of program elsewhere', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    switchProgramElsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(PROGRAM_CHANGED)
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
    expect(server.writeTypes).toEqual([])
  })

  it('should say a confirmed removal changed nothing when the workout was removed elsewhere, with no workout left to show it under', async () => {
    // Arrange — the question about workout A is open; it is then removed from another device
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    removeWorkoutElsewhere()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nothing was changed. This workout is no longer on your record.'
    )
    expect(screen.getByText(/No workouts yet/)).toBeDefined()
    expect(server.writeTypes).toEqual([])
  })

  it('should say a confirmed removal changed nothing when the history then could not be wholly read', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    writeUnreadableWorkoutElsewhere()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — the attempt says so, above the lists, since no workout is offered any more
    expect((await screen.findByRole('alert')).textContent).toContain(
      `Nothing was changed. ${HISTORY_NOT_WHOLLY_READ}`
    )
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('Procedure')).toMatchObject({ 'workout-0': 'completed' })
  })

  it('should say the program was changed when a removal is confirmed after a switch elsewhere to a program with no workouts', async () => {
    // Arrange — no workout is the latest under the other program, so none has actions
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    switchProgramElsewhere()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — said above the lists; workout A is still on the record and listed
    expect((await screen.findByRole('alert')).textContent).toContain(
      `Nothing was changed. ${PROGRAM_CHANGED}`
    )
    expect(screen.getByRole('heading', { name: /^Workout A · Wed, Sep 2/ })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(server.writeTypes).toEqual([])
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
  })

  it('should say the program was changed, not that a later workout started, when the other program has an older workout', async () => {
    // Arrange — an older workout under the other program becomes the latest one offered
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    switchProgramElsewhere()
    seedOlderWorkoutUnderOtherProgram()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert — said above the actions of the workout now offered
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(`Nothing was changed. ${PROGRAM_CHANGED}`)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove' })).toHaveProperty('disabled', false)
    })
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Remove' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect(server.writeTypes).toEqual([])
  })

  it('should say a removal may or may not have landed, above the workout’s actions, when the request was lost and the workout is still there', async () => {
    // Arrange — the transaction never reaches the server
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    server.loseNextRequest()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(NO_ANSWER)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove' })).toHaveProperty('disabled', false)
    })
    expect(
      alert.compareDocumentPosition(screen.getByRole('button', { name: 'Remove' })) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).not.toBe(0)
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
  })

  it('should write nothing, and say the record could not be read, when the read before a confirmed removal fails', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    server.failSearches()

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(RECORD_NOT_READ)
    expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()
    expect(server.writeTypes).toEqual([])
  })

  it('should keep a correction’s sets fixed, and its may-already-be-saved line, when the retry after no answer cannot read the record', async () => {
    // Arrange — a Save with no answer, so the correction may already be saved
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    server.loseNextResponse()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/this correction may already be saved/)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    server.failSearches()

    // Act — save again; this attempt fails before it writes
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — nothing was answered, so the sets stay fixed and the line stays
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(RECORD_NOT_READ)
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    expect(screen.getByText(/this correction may already be saved/)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toHaveProperty(
      'disabled',
      true
    )
    expect(server.writeTypes).toEqual(['transaction'])
  })

  // What another device did since this tab last read (the table at the top)

  it('should refuse a Save over sets corrected elsewhere, show them at the lifts not touched, and save once the lifter has seen them', async () => {
    // Arrange — a correction open with the bench press put right; the squat is then corrected elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await user.click(screen.getByRole('button', { name: 'Bench Press set 5: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Bench Press set 5 reps' })).getByRole('button', {
        name: '4',
      })
    )
    correctSquatSet5Elsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — nothing written; the squat shows what is recorded, the bench press what was entered
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nothing was changed. This workout’s sets were changed on another device after you opened it. Check every lift, then save again.'
    )
    expect(server.writeTypes).toEqual([])
    expect(screen.getByRole('button', { name: 'Squat set 5: 2 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Bench Press set 5: 4 of 5 reps' })).toBeDefined()
    expect(screen.getByText(/This workout’s sets were changed somewhere else/)).toBeDefined()

    // Act — having seen them, save again
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — the bench press is corrected, and the squat is as the other device left it
    expect(await screen.findByRole('heading', { name: 'History' })).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    expect(storedRepsOf('set-0-squat-04')).toBe(2)
    expect(storedRepsOf('set-0-bench-press-04')).toBe(4)
  })

  it('should refuse a Save over a set whose time alone was changed elsewhere, and leave that time as it is', async () => {
    // Arrange — a correction open with the bench press put right; the squat's last set, as many reps, then has a time
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await user.click(screen.getByRole('button', { name: 'Bench Press set 5: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Bench Press set 5 reps' })).getByRole('button', {
        name: '4',
      })
    )
    const squatSet5 = (): Observation.Type | undefined =>
      server.stored('Observation', Observation.Schema).find(({ id }) => id === 'set-0-squat-04')
    const effectivePeriod = {
      start: '2026-09-02T17:40:00.000Z',
      end: '2026-09-02T17:41:00.000Z',
    }
    const recorded = squatSet5()
    if (recorded === undefined) throw new Error('no fifth squat set')
    server.seedResource({
      ...Schema.encodeSync(Observation.Schema)(recorded),
      status: 'corrected',
      effectivePeriod,
    })

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect((await screen.findByRole('alert')).textContent).toContain(
      'This workout’s sets were changed on another device after you opened it.'
    )
    expect(server.writeTypes).toEqual([])

    // Act — having seen them, save again
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(await screen.findByRole('heading', { name: 'History' })).toBeDefined()
    expect(storedRepsOf('set-0-bench-press-04')).toBe(4)
    const squatSet5Saved = squatSet5()
    if (squatSet5Saved === undefined) throw new Error('no fifth squat set')
    expect(Schema.encodeSync(Observation.Schema)(squatSet5Saved)).toMatchObject({ effectivePeriod })
  })

  it('should show the sets as corrected elsewhere when Correct is tapped on a tab left open', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Correct' })
    correctSquatSet5Elsewhere()

    // Act
    await openCorrection(user)

    // Assert
    expect(await screen.findByRole('button', { name: 'Squat set 5: 2 of 5 reps' })).toBeDefined()
    expect(server.writeTypes).toEqual([])
  })

  it('should say a lift changed, with no question left open, when Remove is tapped on a tab left open after its weight was changed elsewhere', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })
    const nextSquatRequest = server
      .stored('ServiceRequest', ServiceRequest.Schema)
      .find(({ id }) => id === 'sr-0-squat')
    server.seedResource({ ...nextSquatRequest, status: 'revoked' })
    server.seedResource({ ...nextSquatRequest, id: 'sr-squat-changed', replaces: [] })

    // Act
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    // Assert
    expect(
      await screen.findByText(
        'Squat changed after this workout (the program or a weight), so it can no longer be corrected or removed.'
      )
    ).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.writeTypes).toEqual([])
  })

  it('should show the workout gone, with no question left open, when Remove is tapped on a tab left open after it was removed elsewhere', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })
    removeWorkoutElsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    // Assert
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.writeTypes).toEqual([])
  })

  it('should list the workout with neither action, and no question left open, when Remove is tapped on a tab left open after a switch of program elsewhere', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Remove' })
    switchProgramElsewhere()

    // Act
    await user.click(screen.getByRole('button', { name: 'Remove' }))

    // Assert — the workout is of a program no longer followed: listed, not changeable
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    })
    expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(server.writeTypes).toEqual([])
  })

  it('should refuse a Save whose decisions were shown by rules edited elsewhere since, show them by the rules as they are, and save once seen', async () => {
    // Arrange — a correction open with the bench press put right; the squat's increment is then made 10 lb elsewhere
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5], 'bench-press': [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await user.click(screen.getByRole('button', { name: 'Bench Press set 5: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Bench Press set 5 reps' })).getByRole('button', {
        name: '4',
      })
    )
    const decisions = screen.getByRole('region', { name: 'After Saving' })
    expect(decisions.textContent).toContain('45 lb → 50 lb · 5/5/5/5/5')
    editProgramElsewhere(squatIncrementTen)

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — nothing written; the squat's next load is shown by the rule as it is, and marked
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Nothing was changed. Your program was edited on another device. Check what each lift becomes, then save again.'
    )
    expect(server.writeTypes).toEqual([])
    await waitFor(() => {
      expect(decisions.textContent).toContain('45 lb → 55 lb · 5/5/5/5/5 · was → 50 lb')
    })

    // Act — having seen it, save again
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert
    expect(await screen.findByRole('heading', { name: 'History' })).toBeDefined()
    expect(server.writeTypes).toEqual(['transaction'])
    expect(storedRepsOf('set-0-bench-press-04')).toBe(4)
  })

  it('should remove the workout when the program was edited elsewhere in a way that leaves every lift its work', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    const dialog = await openRemoveDialog(user)
    editProgramElsewhere(squatIncrementTen)

    // Act
    await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

    // Assert
    expect(await screen.findByText(/No workouts yet/)).toBeDefined()
    expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'entered-in-error' })
    expect(statusesOf('ServiceRequest')).toMatchObject({
      'sr-squat': 'active',
      'sr-0-squat': 'entered-in-error',
    })
  })

  it('should show the next loads by the rule as edited elsewhere, marked, when Correct is tapped on a tab left open', async () => {
    // Arrange
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Correct' })
    editProgramElsewhere(squatIncrementTen)

    // Act
    await openCorrection(user)

    // Assert
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'After Saving' }).textContent).toContain(
        '45 lb → 55 lb · 5/5/5/5/5 · was → 50 lb'
      )
    })
  })

  for (const { edited, edit } of [
    { edited: 'relabelled its day', edit: relabelDayA },
    { edited: 'dropped one of its lifts', edit: dropBarbellRow },
  ]) {
    it(`should say the program was edited, under the workout in place of its actions, when an edit ${edited} before the tab opened`, async () => {
      // Arrange — the workout is on the record, and no longer matches the program
      seedStartedLifter(server)
      seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
      editProgramElsewhere(edit)
      mountStrengthApp(server, { route: `patients/${PATIENT_ID}/workouts` })

      // Assert
      const whyNot = await screen.findByText(PROGRAM_EDITED_PAST_WORKOUT)
      expect(whyNot.closest('div')?.parentElement?.textContent).toMatch(/^Workout A · /)
      expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    })

    it(`should say the program was edited, with no question left open, when Remove is tapped on a tab left open after an edit elsewhere ${edited}`, async () => {
      // Arrange
      const user = userEvent.setup()
      seedStartedLifter(server)
      seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
      await openWorkoutsTab(user, 'B')
      await screen.findByRole('button', { name: 'Remove' })
      editProgramElsewhere(edit)

      // Act
      await user.click(screen.getByRole('button', { name: 'Remove' }))

      // Assert
      expect(await screen.findByText(PROGRAM_EDITED_PAST_WORKOUT)).toBeDefined()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()
      expect(server.writeTypes).toEqual([])
    })

    it(`should say the program was edited, not that the workout is gone, when a removal is confirmed after an edit elsewhere ${edited}`, async () => {
      // Arrange
      const user = userEvent.setup()
      seedStartedLifter(server)
      seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
      await openWorkoutsTab(user, 'B')
      const dialog = await openRemoveDialog(user)
      editProgramElsewhere(edit)

      // Act
      await user.click(within(dialog).getByRole('button', { name: 'Remove workout' }))

      // Assert — the line under the workout says why; it is still listed, and nothing was sent
      expect(await screen.findByText(PROGRAM_EDITED_PAST_WORKOUT)).toBeDefined()
      expect(screen.queryByText(/no longer on your record/)).toBeNull()
      expect(screen.getByRole('heading', { name: /^Workout A · / })).toBeDefined()
      expect(server.writeTypes).toEqual([])
      expect(statusesOf('Procedure')).toEqual({ 'workout-0': 'completed' })
    })

    it(`should say the program was edited, where the decisions would be, when a correction is saved after an edit elsewhere ${edited}`, async () => {
      // Arrange
      const user = userEvent.setup()
      seedStartedLifter(server)
      seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
      await openWorkoutsTab(user, 'B')
      await openCorrection(user)
      await chooseSquatSet5Reps(user, '3')
      editProgramElsewhere(edit)

      // Act
      await user.click(screen.getByRole('button', { name: 'Save' }))

      // Assert — the form keeps the sets entered
      expect((await screen.findByRole('alert')).textContent).toContain(PROGRAM_EDITED_PAST_WORKOUT)
      expect(screen.queryByText(/no longer on your record/)).toBeNull()
      expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
      expect(server.writeTypes).toEqual([])
    })
  }

  it('should keep showing the sets the record holds when a correction that landed unanswered is saved again after a workout was submitted elsewhere', async () => {
    // Arrange — set 5 corrected to 3 and saved; the write lands, its answer is lost, the record is read again
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await openCorrection(user)
    await chooseSquatSet5Reps(user, '3')
    server.loseNextResponse()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/this correction may already be saved/)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false)
    })
    expect(storedRepsOf('set-0-squat-04')).toBe(3)
    // Workout B is then submitted from another device
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act — save again
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — refused for the later workout; the form shows the 3 the record holds, and claims no change elsewhere
    expect(
      await screen.findByText(
        'A later workout has started, so this one can no longer be corrected or removed.'
      )
    ).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 5: 3 of 5 reps' })).toBeDefined()
    expect(screen.queryByText(/changed somewhere else/)).toBeNull()
    expect(server.writeTypes).toEqual(['transaction'])
  })

  it('should keep showing the sets the record holds when Correct was tapped on a tab left open and a workout is then submitted elsewhere', async () => {
    // Arrange — the tab holds 5/5/5/5/5; set 5 is corrected to 2 elsewhere; "Correct" reads that
    const user = userEvent.setup()
    seedStartedLifter(server)
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })
    await openWorkoutsTab(user, 'B')
    await screen.findByRole('button', { name: 'Correct' })
    correctSquatSet5Elsewhere()
    await openCorrection(user)
    await screen.findByRole('button', { name: 'Squat set 5: 2 of 5 reps' })
    await user.click(screen.getByRole('button', { name: 'Squat set 4: 5 of 5 reps' }))
    await user.click(
      within(screen.getByRole('group', { name: 'Squat set 4 reps' })).getByRole('button', {
        name: '4',
      })
    )
    // Workout B is then submitted from another device
    seedWorkout(server, { squat: [5, 5, 5, 5, 5] })

    // Act
    await user.click(screen.getByRole('button', { name: 'Save' }))

    // Assert — refused for the later workout; set 5 still shows the 2 the record holds
    expect(
      await screen.findByText(
        'A later workout has started, so this one can no longer be corrected or removed.'
      )
    ).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 5: 2 of 5 reps' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Squat set 4: 4 of 5 reps' })).toBeDefined()
    expect(server.writeTypes).toEqual([])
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
