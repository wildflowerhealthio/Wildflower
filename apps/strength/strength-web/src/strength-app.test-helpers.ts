import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  Observation,
  PlanDefinition,
  Procedure,
  ServiceRequest,
} from '@wildflowerhealthio/fhir-r4/resources'
import { stubRouteTabsBrowserApis } from '@wildflowerhealthio/react-tundraish/test-helpers'
import type { SmartAppPage } from '@wildflowerhealthio/smart-app-react'
import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  StrengthFeature,
  Load,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import {
  cleanUntimedSetsOf,
  made,
  type SetRepsByExerciseId,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, Option, Schema } from 'effect'
import { createElement, type ReactNode, StrictMode } from 'react'
import { onTestFinished, vi } from 'vite-plus/test'

import { StrengthRouter } from './app.tsx'
import {
  type FakeFhirServer,
  fakeFhirServer,
  resourceTypeOfWire,
} from './fake-fhir-server.test-helpers.ts'

/**
 * The app's own wiring, end to end, over an in-process FHIR server
 * (`fake-fhir-server.test-helpers.ts`): reads go through the real
 * `fhir-r4-react/smart` page readers and writes through the real
 * `persistTransactionBundle`, both on the real `smartRuntimeFor`, and every decision
 * through the real `strength-core`. Only the SMART handshake (which needs a
 * browser redirect) and `useRedirectToRootOnFailure` (which would navigate away)
 * are stubbed, in `app.test.tsx`.
 *
 * What only this layer can show: that what the screens hand back is what
 * lands on the server, and reads back as the record the next screen shows;
 * that a retry rewrites the same ids; that every write is addressed to the
 * FHIR base with the granted token; and that what the server holds but the
 * app cannot read is said, not dropped.
 */

const PATIENT_ID = 'pat-1'
const SUBJECT = { reference: `Patient/${PATIENT_ID}` }
/** The lifter's own `Patient`, which the app names under its title. */
const PATIENT_WIRE = {
  resourceType: 'Patient',
  id: PATIENT_ID,
  name: [{ given: ['Ada'], family: 'Lovelace' }],
  birthDate: '1990-01-01',
}
/** When every workout in these tests is submitted. */
const SUBMITTED_AT = '2026-09-28T18:30:00.000Z'

/** The StrongLifts 5×5 program a seeded lifter follows. */
const SEEDED_PLAN_DEFINITION_ID = 'pd-strong-lifts'
const seededTrainingPlanDefinition =
  StrongLifts5x5.trainingPlanDefinition(SEEDED_PLAN_DEFINITION_ID)

/**
 * How long one end-to-end test may take: generous, since a file's first test
 * also pays for loading and first rendering every screen, and the files run
 * side by side.
 */
const END_TO_END_TIMEOUT_MILLIS = 20_000

/** The directory the app is served from in these tests. */
const BASEPATH = '/strength/'

/** Put back the browser APIs the running test stubbed. */
let restoreBrowserApis: () => void = () => undefined

/** `HTMLDialogElement.showModal` as jsdom lacks it: the dialog gains `open`. */
function showModalAsOpen(this: HTMLDialogElement): void {
  this.setAttribute('open', '')
}

/** `HTMLDialogElement.close` as jsdom lacks it: the dialog loses `open`, and fires `close`. */
function closeAsNotOpen(this: HTMLDialogElement): void {
  this.removeAttribute('open')
  this.dispatchEvent(new Event('close'))
}

/**
 * jsdom has no native `<dialog>`: `showModal` and `close` are modelled as the
 * `open` attribute until the returned function puts the originals back.
 */
const stubDialogBrowserApis = (): (() => void) => {
  const descriptors = (['showModal', 'close'] as const).map(
    (method) =>
      [method, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method)] as const
  )
  HTMLDialogElement.prototype.showModal = showModalAsOpen
  HTMLDialogElement.prototype.close = closeAsNotOpen
  return () => {
    for (const [method, descriptor] of descriptors) {
      if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, method)
      else Object.defineProperty(HTMLDialogElement.prototype, method, descriptor)
    }
  }
}

/**
 * Start a test: a server holding only the lifter's `Patient`, the clock
 * stopped at {@link SUBMITTED_AT}, nothing kept in `localStorage`, and the
 * browser APIs the page reads that jsdom lacks stubbed: its `RouteTabs`'s
 * (`react-tundraish`'s `stubRouteTabsBrowserApis`) and the `<dialog>` that
 * asks before a workout is submitted with sets not entered.
 */
const startStrengthTest = (): FakeFhirServer => {
  window.localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(SUBMITTED_AT))
  const restoreRouteTabs = stubRouteTabsBrowserApis()
  const restoreDialogs = stubDialogBrowserApis()
  restoreBrowserApis = () => {
    restoreRouteTabs()
    restoreDialogs()
  }
  const server = fakeFhirServer()
  server.seedWire(PATIENT_WIRE)
  return server
}

/** End a test: unmount what it rendered, restart the clock and put the stubs back. */
const endStrengthTest = (): void => {
  cleanup()
  vi.useRealTimers()
  restoreBrowserApis()
}

// ---------------------------------------------------------------------------
// The lifter's record, built through strength-core
// ---------------------------------------------------------------------------

/** The `strength-training` category as hand-written wire carries it. */
const [strengthCategorySystem = '', strengthCategoryCode = ''] = StrengthFeature.TOKEN.split('|')
const strengthCategoryWire = {
  coding: [{ system: strengthCategorySystem, code: strengthCategoryCode }],
}

/** The seeded lifter's first `ExerciseRequest`s: StrongLifts at its starting loads, as `sr-<exercise id>`. */
const seededExerciseRequests = (): readonly ExerciseRequest.Type[] =>
  made(
    ExerciseRequest.makeForEachExercise({
      subject: SUBJECT_REFERENCE,
      trainingPlanDefinition: seededTrainingPlanDefinition,
      startingLoads: StrongLifts5x5.STARTING_LOADS,
      mintServiceRequestId: (exerciseId) => `sr-${exerciseId}`,
      authoredOn: DateTime.unsafeMake('2026-09-01T09:00:00Z'),
    })
  )

/** The seeded lifter's `subject`, as the app writes it. */
const SUBJECT_REFERENCE = IdentifierAndReference.referenceTo({
  resourceType: 'Patient',
  id: PATIENT_ID,
})

/** Seed a lifter who has just started StrongLifts 5×5: the program and its requests. */
const seedStartedLifter = (server: FakeFhirServer): void => {
  server.seedResource(seededTrainingPlanDefinition)
  for (const exerciseRequest of seededExerciseRequests()) server.seedResource(exerciseRequest)
}

/**
 * The workout due next as `PlannedWorkout.submit` writes it, with
 * `setsByExerciseId`, from what the server holds, a day after the last
 * workout it holds.
 */
const submittedNextWorkout = (
  server: FakeFhirServer,
  setsByExerciseId: PlannedWorkout.SetsByExerciseId
): PlannedWorkout.Submitted => {
  const index = server.storedIds('Procedure').length
  const start = DateTime.unsafeMake(Date.UTC(2026, 8, 2 + index, 17, 30))
  return made(
    PlannedWorkout.submit({
      plannedWorkout: made(
        PlannedWorkout.make({
          trainingPlanDefinition: seededTrainingPlanDefinition,
          exerciseRequests: server.stored('ServiceRequest', exerciseRequestWireSchema),
          workoutProcedures: server.stored('Procedure', workoutProcedureWireSchema),
          exerciseSetObservations: server.stored('Observation', exerciseSetObservationWireSchema),
        })
      ),
      subject: SUBJECT_REFERENCE,
      start,
      end: DateTime.addDuration(start, '1 hour'),
      setsByExerciseId,
      mintId: (idToMint) => {
        if (idToMint.resourceType === 'Procedure') return `workout-${index}`
        if (idToMint.resourceType === 'Observation')
          return `set-${index}-${idToMint.exerciseId}-${String(idToMint.setIndex).padStart(2, '0')}`
        return `sr-${index}-${idToMint.exerciseId}`
      },
    })
  )
}

/** Seed the workout due next ({@link submittedNextWorkout}) with `setRepsByExerciseId`, each set clean. */
const seedWorkout = (server: FakeFhirServer, setRepsByExerciseId: SetRepsByExerciseId): void => {
  const submitted = submittedNextWorkout(server, cleanUntimedSetsOf(setRepsByExerciseId))
  server.seedResource(submitted.workoutProcedure)
  for (const set of submitted.exerciseSetObservations) server.seedResource(set)
  for (const { decision, current, next } of submitted.exerciseRequestProgresses) {
    if (decision === 'hold') continue
    server.seedResource(current)
    for (const nextExerciseRequest of Option.toArray(next)) server.seedResource(nextExerciseRequest)
  }
}

/**
 * "Submit workout" with sets not entered, then "Finish workout" in the dialog
 * that asks first.
 */
const submitWorkoutWithSetsNotEntered = async (
  user: ReturnType<typeof userEvent.setup>
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'Submit workout' }))
  await user.click(screen.getByRole('button', { name: 'Finish workout' }))
}

/** Tap each of an exercise's `sets` set buttons once: each set done at the reps asked for. */
const tapEverySet = async (
  user: ReturnType<typeof userEvent.setup>,
  exerciseName: string,
  sets: number
): Promise<void> => {
  const group = screen.getByRole('group', { name: `${exerciseName} sets` })
  for (let set = 1; set <= sets; set++) {
    // oxlint-disable-next-line no-await-in-loop -- a lifter taps one set after another
    await user.click(
      within(group).getByRole('button', { name: `${exerciseName} set ${set}: not done` })
    )
  }
}

// ---------------------------------------------------------------------------
// Decoding what the server holds, as the app's readers decode it
// ---------------------------------------------------------------------------

const trainingPlanDefinitionWireSchema = Schema.compose(
  PlanDefinition.Schema,
  TrainingPlanDefinition.Schema
)
const exerciseRequestWireSchema = Schema.compose(ServiceRequest.Schema, ExerciseRequest.Schema)
const workoutProcedureWireSchema = Schema.compose(Procedure.Schema, WorkoutProcedure.Schema)
const exerciseSetObservationWireSchema = Schema.compose(
  Observation.Schema,
  ExerciseSetObservation.Schema
)

/** The resources of `resourceType` in one written batch, decoded through `schema`. */
const decodedOfType = <A, I>(
  batch: readonly unknown[] | undefined,
  resourceType: string,
  schema: Schema.Schema<A, I>
): readonly A[] =>
  (batch ?? [])
    .filter((wire) => resourceTypeOfWire(wire) === resourceType)
    .map((wire) => Schema.decodeUnknownSync(schema)(wire))

/** Each request's load value by exercise id. */
const loadsByExerciseId = (
  exerciseRequests: readonly ExerciseRequest.Type[]
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    exerciseRequests.map((exerciseRequest) => [
      ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)),
      Load.valueOf(ExerciseRequest.loadOf(exerciseRequest)),
    ])
  )

/** Each starting load's value by exercise id. */
const loadsOf = (startingLoads: ExerciseRequest.StartingLoads): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(startingLoads).map(([exerciseId, load]) => [exerciseId, Load.valueOf(load)])
  )

// ---------------------------------------------------------------------------
// Mounting the app
// ---------------------------------------------------------------------------

/** Render `node` under StrictMode over a retry-free `QueryClient`, as `SmartAppRoot` would provide one. */
const renderWithQueryClient = (node: ReactNode, queryClient = testQueryClient()): void => {
  render(
    createElement(
      StrictMode,
      null,
      createElement(QueryClientProvider, { client: queryClient }, node)
    )
  )
}

const testQueryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

/**
 * The page the app's router runs over in a test: the window's history at the
 * address bar as it is, under {@link BASEPATH}, destroyed as the test
 * finishes, as a page never needs to.
 */
const openTestPage = (): SmartAppPage => {
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
  })
  return { basepath: BASEPATH, history }
}

/**
 * Mount the app's router over `server`, through the real runtime, for a
 * launch naming the lifter {@link PATIENT_ID}, at `route` under
 * {@link BASEPATH}: the lifter's page unless told otherwise. Returns the
 * page the router runs over.
 */
const mountStrengthApp = (
  server: FakeFhirServer,
  { route = `patients/${PATIENT_ID}` }: { readonly route?: string } = {}
): SmartAppPage => {
  window.history.replaceState(null, '', `${BASEPATH}${route}`)
  const page = openTestPage()
  renderWithQueryClient(
    server.underRuntime(PATIENT_ID, (runtime) => createElement(StrengthRouter, { page, runtime }))
  )
  return page
}

/** Seed a second patient, Grace Hopper, under `id`. */
const seedPatient = (server: FakeFhirServer, id: string): void => {
  server.seedWire({
    resourceType: 'Patient',
    id,
    name: [{ given: ['Grace'], family: 'Hopper' }],
    birthDate: '1906-12-09',
  })
}

/** The tab strip's link to `label`. */
const tabLink = (label: string): HTMLElement => screen.getByRole('link', { name: label })

/** The address bar's path under {@link BASEPATH}. */
const currentRoute = (): string => window.location.pathname.slice(BASEPATH.length)

export {
  BASEPATH,
  currentRoute,
  decodedOfType,
  END_TO_END_TIMEOUT_MILLIS,
  endStrengthTest,
  exerciseRequestWireSchema,
  exerciseSetObservationWireSchema,
  strengthCategoryWire,
  loadsByExerciseId,
  loadsOf,
  mountStrengthApp,
  PATIENT_ID,
  openTestPage,
  renderWithQueryClient,
  SEEDED_PLAN_DEFINITION_ID,
  seededExerciseRequests,
  seedPatient,
  seedStartedLifter,
  seedWorkout,
  startStrengthTest,
  stubDialogBrowserApis,
  submittedNextWorkout,
  submitWorkoutWithSetsNotEntered,
  SUBJECT,
  SUBMITTED_AT,
  tabLink,
  tapEverySet,
  trainingPlanDefinitionWireSchema,
  workoutProcedureWireSchema,
}
