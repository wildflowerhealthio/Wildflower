import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { SmartRuntimeContext, smartRuntimeFor } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerJson,
  answerStatus,
  bundleOf,
  STUB_FHIR_BASE,
  stubConnection,
  stubFhirServer,
  type StubFhirServer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import {
  ExerciseConcept,
  ExerciseRequest,
  PlannedWorkout,
  StrongLifts5x5,
  type TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { type LiftSettings, SessionHandoff } from '@wildflowerhealthio/watch-lifts-core-js'
import { DateTime, Either, Option, Schema } from 'effect'
import { createElement } from 'react'
import { vi } from 'vite-plus/test'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import { SessionPage } from './session-page.tsx'

/**
 * The page's own wiring, over a stub FHIR server holding lifters' records:
 * reads go through the real `fhir-r4-react/smart` readers and
 * `strength-record`'s `readTrainingRecord` on the real `smartRuntimeFor`, and
 * every record is built through `strength-core`'s `make`s and
 * `PlannedWorkout.submit`, as Strength writes it.
 */

/** A lifter on the server: their `Patient` id and the name on it. */
interface SeededLifter {
  readonly patientId: string
  readonly given: string
  readonly family: string
}

const ADA: SeededLifter = { patientId: 'ada', given: 'Ada', family: 'Lovelace' }
const GRACE: SeededLifter = { patientId: 'grace', given: 'Grace', family: 'Hopper' }
const MARY: SeededLifter = { patientId: 'mary', given: 'Mary', family: 'Somerville' }

/** The weights the page is opened with in these tests. */
const OPENED_WEIGHTS: LiftSettings.Type = {
  weights: [
    [115, 110, 95, 75, 185],
    [120, 90, 85, 60, 205],
  ],
}

/** The fields of a stored resource the stub server searches on. */
const StoredResourceFields = Schema.Struct({
  resourceType: Schema.String,
  subject: Schema.optional(Schema.Struct({ reference: Schema.optional(Schema.String) })),
  basedOn: Schema.optional(
    Schema.Array(Schema.Struct({ reference: Schema.optional(Schema.String) }))
  ),
})
const fieldsOf = Schema.decodeUnknownSync(StoredResourceFields)

/** A stub FHIR server holding lifters' records, and how its searches fail. */
interface LiftersServer {
  readonly server: StubFhirServer
  /** Store `resource` as Strength writes one: its JSON. */
  readonly seed: (resource: unknown) => void
  /** Fail every search of `patientId`'s lifting requests from now on. */
  readonly failTrainingOf: (patientId: string) => void
}

/**
 * A stub server answering each search from what was seeded, by resource type
 * and the `patient` and `based-on` parameters the readers send.
 */
const liftersServer = (): LiftersServer => {
  const stored: unknown[] = []
  const failingPatientIds = new Set<string>()
  const server = stubFhirServer({
    [STUB_FHIR_BASE]: (request) => {
      const { pathname, searchParams } = new URL(request.url)
      const resourceType = pathname.split('/').at(-1) ?? ''
      const patientId = searchParams.get('patient')
      const basedOn = searchParams.get('based-on')
      if (
        resourceType === 'ServiceRequest' &&
        patientId !== null &&
        failingPatientIds.has(patientId)
      ) {
        return answerStatus(403)(request)
      }
      const found = stored.filter((resource) => {
        const fields = fieldsOf(resource)
        return (
          fields.resourceType === resourceType &&
          (patientId === null || fields.subject?.reference === `Patient/${patientId}`) &&
          (basedOn === null ||
            (fields.basedOn ?? []).some(({ reference }) => reference === basedOn))
        )
      })
      return answerJson(bundleOf(found))(request)
    },
  })
  return {
    server,
    seed: (resource) => {
      stored.push(JSON.parse(JSON.stringify(resource)))
    },
    failTrainingOf: (patientId) => {
      failingPatientIds.add(patientId)
    },
  }
}

const subjectOf = ({ patientId }: SeededLifter): IdentifierAndReference.ReferenceType =>
  IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: patientId })

/** The lifter's own StrongLifts 5×5 program, as Strength starts one per lifter. */
const trainingPlanDefinitionOf = ({ patientId }: SeededLifter): TrainingPlanDefinition.Type =>
  StrongLifts5x5.trainingPlanDefinition(`pd-${patientId}`)

/** The lifter's requests at StrongLifts' starting loads, `sr-<patient id>-<exercise id>`. */
const startingExerciseRequestsOf = (lifter: SeededLifter): readonly ExerciseRequest.Type[] =>
  made(
    ExerciseRequest.makeForEachExercise({
      subject: subjectOf(lifter),
      trainingPlanDefinition: trainingPlanDefinitionOf(lifter),
      startingLoads: StrongLifts5x5.STARTING_LOADS,
      mintServiceRequestId: (exerciseId) => `sr-${lifter.patientId}-${exerciseId}`,
      authoredOn: DateTime.unsafeMake('2026-09-01T09:00:00Z'),
    })
  )

/** Seed a person with no lifting on their record. */
const seedPatient = ({ seed }: LiftersServer, lifter: SeededLifter): void => {
  seed({
    resourceType: 'Patient',
    id: lifter.patientId,
    name: [{ given: [lifter.given], family: lifter.family }],
  })
}

/**
 * Seed a lifter who has just started StrongLifts 5×5, so day A is due;
 * `withoutRequestAt` leaves out their request at that exercise.
 */
const seedStartedLifter = (
  liftersOn: LiftersServer,
  lifter: SeededLifter,
  { withoutRequestAt }: { readonly withoutRequestAt?: string } = {}
): void => {
  seedPatient(liftersOn, lifter)
  liftersOn.seed(trainingPlanDefinitionOf(lifter))
  for (const exerciseRequest of startingExerciseRequestsOf(lifter)) {
    if (ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) !== withoutRequestAt) {
      liftersOn.seed(exerciseRequest)
    }
  }
}

/**
 * Seed a lifter one workout into StrongLifts 5×5, so day B is due: day A
 * performed with no set entered, which holds every load.
 */
const seedLifterDueDayB = (liftersOn: LiftersServer, lifter: SeededLifter): void => {
  seedStartedLifter(liftersOn, lifter)
  const start = DateTime.unsafeMake('2026-09-02T17:30:00Z')
  const submitted = made(
    PlannedWorkout.submit({
      plannedWorkout: made(
        PlannedWorkout.make({
          trainingPlanDefinition: trainingPlanDefinitionOf(lifter),
          exerciseRequests: startingExerciseRequestsOf(lifter),
          workoutProcedures: [],
          exerciseSetObservations: [],
        })
      ),
      subject: subjectOf(lifter),
      start,
      end: DateTime.addDuration(start, '1 hour'),
      setRepsByExerciseId: {},
      mintId: (idToMint) => `${idToMint.resourceType}-${lifter.patientId}-0`,
    })
  )
  liftersOn.seed(submitted.workoutProcedure)
}

/** A `Map`-backed stand-in for Web Storage. */
const memoryStorage = (): {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
} => {
  const kept = new Map<string, string>()
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value)
    },
  }
}

/** A store that starts from `patientIds` and records each choice kept. */
const chosenLiftersStarting = (
  patientIds: readonly string[]
): ChosenLiftersStore & { readonly remembered: (readonly string[])[] } => {
  const remembered: (readonly string[])[] = []
  return {
    remembered,
    recall: () => patientIds,
    remember: (chosen) => {
      remembered.push(chosen)
    },
  }
}

/** Mounts the session page, signed in to `liftersOn`'s server. */
const mountSessionPage = (
  liftersOn: LiftersServer,
  {
    returnTo = ReturnTarget.DEFAULT,
    chosenLifters = chosenLiftersStarting([]),
  }: { readonly returnTo?: string; readonly chosenLifters?: ChosenLiftersStore } = {}
): ReturnType<typeof vi.fn<(url: string) => void>> => {
  const navigate = vi.fn<(url: string) => void>()
  const runtime = smartRuntimeFor(
    stubConnection({ accessToken: Option.some('lifters-token') }),
    liftersOn.server.transport
  )
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
      createElement(
        SmartRuntimeContext,
        { value: runtime },
        createElement(SessionPage, {
          returnTargets: {
            rememberFrom: (): void => undefined,
            recall: () => ReturnTarget.decode(returnTo),
          },
          openedWeights: { rememberFrom: (): void => undefined, recall: () => OPENED_WEIGHTS },
          chosenLifters,
          navigate,
        })
      )
    )
  )
  return navigate
}

/** What `navigate` was last handed past `returnTo`, decoded as the hand-off. */
const handedOff = (
  navigate: ReturnType<typeof vi.fn<(url: string) => void>>,
  returnTo: string = ReturnTarget.DEFAULT
): SessionHandoff.Type =>
  Either.getOrThrow(
    SessionHandoff.fromJson(
      decodeURIComponent((navigate.mock.lastCall?.[0] ?? '').slice(returnTo.length))
    )
  )

export {
  ADA,
  chosenLiftersStarting,
  GRACE,
  handedOff,
  liftersServer,
  type LiftersServer,
  MARY,
  memoryStorage,
  mountSessionPage,
  OPENED_WEIGHTS,
  seedLifterDueDayB,
  seedPatient,
  seedStartedLifter,
}
