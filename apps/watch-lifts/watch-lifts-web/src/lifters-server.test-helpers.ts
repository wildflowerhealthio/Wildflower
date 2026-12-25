import {
  answerJson,
  answerStatus,
  bundleOf,
  STUB_FHIR_BASE,
  stubFhirServer,
  type StubFhirServer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  ExerciseConcept,
  ExerciseRequest,
  type Load,
  PlannedWorkout,
  StrongLifts5x5,
  type TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { made } from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, Schema } from 'effect'

/**
 * A stub FHIR server holding lifters' records, for the page's own wiring
 * (`session-page.test-helpers.ts`): every record is built through
 * `strength-core`'s `make`s and `PlannedWorkout.submit`, as Strength writes
 * it. Nothing here needs a test runner, so a harness can serve the page from
 * it too.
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

/** The lifter's requests at `startingLoads`, `sr-<patient id>-<exercise id>`. */
const startingExerciseRequestsOf = (
  lifter: SeededLifter,
  startingLoads: Readonly<Record<string, Load.Type>> = StrongLifts5x5.STARTING_LOADS
): readonly ExerciseRequest.Type[] =>
  made(
    ExerciseRequest.makeForEachExercise({
      subject: subjectOf(lifter),
      trainingPlanDefinition: trainingPlanDefinitionOf(lifter),
      startingLoads,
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
 * `withoutRequestAt` leaves out their request at that exercise, `startingLoads`
 * starts them elsewhere than the program's starting loads, and `inKilograms`
 * stores every load's number as kilograms.
 */
const seedStartedLifter = (
  liftersOn: LiftersServer,
  lifter: SeededLifter,
  {
    withoutRequestAt,
    startingLoads,
    inKilograms = false,
  }: {
    readonly withoutRequestAt?: string
    readonly startingLoads?: Readonly<Record<string, Load.Type>>
    readonly inKilograms?: boolean
  } = {}
): void => {
  seedPatient(liftersOn, lifter)
  liftersOn.seed(trainingPlanDefinitionOf(lifter))
  for (const exerciseRequest of startingExerciseRequestsOf(lifter, startingLoads)) {
    if (ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) !== withoutRequestAt) {
      liftersOn.seed(
        inKilograms
          ? JSON.parse(JSON.stringify(exerciseRequest).replaceAll('[lb_av]', 'kg'))
          : exerciseRequest
      )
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

export {
  ADA,
  GRACE,
  liftersServer,
  type LiftersServer,
  MARY,
  seedLifterDueDayB,
  seedPatient,
  seedStartedLifter,
}
