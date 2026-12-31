import {
  answerJson,
  answerStatus,
  bundleOf,
  dropRequest,
  STUB_FHIR_BASE,
  type StubAnswer,
  stubFhirServer,
  type StubFhirServer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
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
  /** The birth date on it, when it has one. */
  readonly birthDate?: string
}

const ADA: SeededLifter = { patientId: 'ada', given: 'Ada', family: 'Lovelace' }
const GRACE: SeededLifter = { patientId: 'grace', given: 'Grace', family: 'Hopper' }
const MARY: SeededLifter = { patientId: 'mary', given: 'Mary', family: 'Somerville' }

/** The fields of a stored resource the stub server searches on. */
const StoredResourceFields = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.Struct({ reference: Schema.optional(Schema.String) })),
  basedOn: Schema.optional(
    Schema.Array(Schema.Struct({ reference: Schema.optional(Schema.String) }))
  ),
})
const fieldsOf = Schema.decodeUnknownSync(StoredResourceFields)

/** The bundle a write submits, as far as the stub server reads it. */
const SubmittedBundle = Schema.parseJson(
  Schema.Struct({
    type: Schema.String,
    entry: Schema.Array(Schema.Struct({ resource: Schema.Unknown })),
  })
)

/** What the stub server does with a submitted `Bundle`. */
type WriteAnswer = 'storing' | 'refusing' | 'storingUnanswered'

/** A stub FHIR server holding lifters' records, and how its searches and writes fail. */
interface LiftersServer {
  readonly server: StubFhirServer
  /** Store `resource` as Strength writes one: its JSON. */
  readonly seed: (resource: unknown) => void
  /** The stored resources of `resourceType`, as JSON. */
  readonly storedOf: (resourceType: string) => readonly unknown[]
  /** The type of each `Bundle` submitted, refused ones included. */
  readonly submittedBundleTypes: readonly string[]
  /** How the server answers a submitted `Bundle` from now on: stores it, refuses it, or stores it and loses the answer. */
  readonly answerWritesBy: (writeAnswer: WriteAnswer) => void
  /** Fail every search of `patientId`'s lifting requests from now on. */
  readonly failTrainingOf: (patientId: string) => void
  /** Answer the read of `reference`, `Patient/<id>` or `Procedure/<id>`, with `answer` from now on. */
  readonly answerReadOf: (reference: string, answer: StubAnswer) => void
}

/** The query parameter the stub server pages its patient list by. */
const PATIENTS_FROM = 'from'

/**
 * A stub server answering from what was seeded: each search by resource type
 * and the `patient` and `based-on` parameters the readers send, and a read of
 * `Patient/<id>` or `Procedure/<id>` with that resource or a 404. A submitted
 * `Bundle` is stored whole. With `patientPageSize`, the patient list comes
 * that many to a page.
 */
const liftersServer = ({
  patientPageSize = Number.POSITIVE_INFINITY,
}: { readonly patientPageSize?: number } = {}): LiftersServer => {
  const stored: unknown[] = []
  const failingPatientIds = new Set<string>()
  const answersByReference = new Map<string, StubAnswer>()
  const submittedBundleTypes: string[] = []
  let writeAnswer: WriteAnswer = 'storing'
  const store = (resource: unknown): void => {
    const { resourceType, id } = fieldsOf(resource)
    const index = stored.findIndex((earlier) => {
      const fields = fieldsOf(earlier)
      return fields.resourceType === resourceType && fields.id === id
    })
    if (index === -1) stored.push(resource)
    else stored[index] = resource
  }
  const answerSubmitted: StubAnswer = (request) => {
    if (request.body._tag !== 'Uint8Array') throw new Error('a write must have a JSON body')
    const { type, entry } = Schema.decodeUnknownSync(SubmittedBundle)(
      new TextDecoder().decode(request.body.body)
    )
    submittedBundleTypes.push(type)
    if (writeAnswer === 'refusing') return answerStatus(500)(request)
    for (const { resource } of entry) store(resource)
    if (writeAnswer === 'storingUnanswered') return dropRequest(request)
    return answerJson({
      resourceType: 'Bundle',
      type: `${type}-response`,
      entry: entry.map(() => ({ response: { status: '201 Created' } })),
    })(request)
  }
  const server = stubFhirServer({
    [STUB_FHIR_BASE]: (request) => {
      if (request.method === 'POST') return answerSubmitted(request)
      const { pathname, searchParams } = new URL(request.url)
      const [lastSegment = '', segmentBefore] = pathname.split('/').toReversed()
      if (segmentBefore === 'Patient' || segmentBefore === 'Procedure') {
        const answer = answersByReference.get(`${segmentBefore}/${lastSegment}`)
        if (answer !== undefined) return answer(request)
        const found = stored.find((resource) => {
          const fields = fieldsOf(resource)
          return fields.resourceType === segmentBefore && fields.id === lastSegment
        })
        return found === undefined ? answerStatus(404)(request) : answerJson(found)(request)
      }
      const resourceType = lastSegment
      const patientId = searchParams.get('patient')
      const basedOn = searchParams.get('based-on')
      const status = searchParams.get('status')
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
          (status === null || fields.status === status) &&
          (patientId === null || fields.subject?.reference === `Patient/${patientId}`) &&
          (basedOn === null ||
            (fields.basedOn ?? []).some(({ reference }) => reference === basedOn))
        )
      })
      if (resourceType !== 'Patient') {
        return answerJson(bundleOf(found))(request)
      }
      const from = Number(searchParams.get(PATIENTS_FROM) ?? '0')
      const next = from + patientPageSize
      return answerJson(
        bundleOf(
          found.slice(from, next),
          next < found.length ? `${STUB_FHIR_BASE}/Patient?${PATIENTS_FROM}=${next}` : undefined
        )
      )(request)
    },
  })
  return {
    server,
    seed: (resource) => {
      stored.push(JSON.parse(JSON.stringify(resource)))
    },
    storedOf: (resourceType) =>
      stored.filter((resource) => fieldsOf(resource).resourceType === resourceType),
    submittedBundleTypes,
    answerWritesBy: (next) => {
      writeAnswer = next
    },
    failTrainingOf: (patientId) => {
      failingPatientIds.add(patientId)
    },
    answerReadOf: (reference, answer) => {
      answersByReference.set(reference, answer)
    },
  }
}

const subjectOf = ({ patientId }: SeededLifter): IdentifierAndReference.ReferenceType =>
  IdentifierAndReference.referenceTo({ resourceType: 'Patient', id: patientId })

/** Which unit a seeded lifter's program moves its loads in. */
type ProgramUnit = '[lb_av]' | 'kg'

const kilograms = (value: number): Load.Type => made(Load.make({ value, unit: 'kg' }))

/** StrongLifts' starting loads for a lifter whose plates are in kilograms: the 20 kg bar, 30 kg and 40 kg. */
const STARTING_LOADS_IN_KILOGRAMS: Readonly<Record<StrongLifts5x5.Lift, Load.Type>> = {
  squat: kilograms(20),
  'bench-press': kilograms(20),
  'barbell-row': kilograms(30),
  'overhead-press': kilograms(20),
  deadlift: kilograms(40),
}

/** A StrongLifts lift as a lifter with kilogram plates runs it. */
const kilogramExerciseOf = (lift: StrongLifts5x5.Lift): TrainingPlanDefinition.Exercise.Type =>
  made(
    TrainingPlanDefinition.Exercise.make({
      exerciseConcept: StrongLifts5x5.EXERCISES[lift],
      sets: lift === 'deadlift' ? 1 : 5,
      reps: 5,
      progressionRule: made(
        TrainingPlanDefinition.ProgressionRule.make({
          unit: 'kg',
          increment: lift === 'deadlift' ? 5 : 2.5,
          failuresBeforeDeload: 3,
          deloadFraction: 0.1,
          minimumLoad: 20,
          loadStep: 2.5,
        })
      ),
    })
  )
/** A day of those lifts. */
const kilogramDayOf = (
  label: string,
  lifts: ReadonlyArray<StrongLifts5x5.Lift>
): TrainingPlanDefinition.Day.Type =>
  made(
    TrainingPlanDefinition.Day.make({
      label,
      trainingPlanDefinitionExercises: lifts.map(kilogramExerciseOf),
    })
  )
/**
 * StrongLifts 5×5 as a lifter with kilogram plates runs it: the days, lifts
 * and title of `StrongLifts5x5.trainingPlanDefinition`, every rule moving in
 * kilograms from the 20 kg bar, built through the same `make`s.
 */
const strongLiftsInKilograms = (planDefinitionId: string): TrainingPlanDefinition.Type =>
  made(
    TrainingPlanDefinition.make({
      planDefinitionId,
      title: 'StrongLifts 5×5',
      trainingPlanDefinitionDays: [
        kilogramDayOf('A', ['squat', 'bench-press', 'barbell-row']),
        kilogramDayOf('B', ['squat', 'overhead-press', 'deadlift']),
      ],
    })
  )

/** The lifter's own StrongLifts 5×5 program, as Strength starts one per lifter, in `unit`. */
const trainingPlanDefinitionOf = (
  { patientId }: SeededLifter,
  unit: ProgramUnit = '[lb_av]'
): TrainingPlanDefinition.Type =>
  unit === 'kg'
    ? strongLiftsInKilograms(`pd-${patientId}`)
    : StrongLifts5x5.trainingPlanDefinition(`pd-${patientId}`)

/** The lifter's requests at `startingLoads`, `sr-<patient id>-<exercise id>`, under their program in `unit`. */
const startingExerciseRequestsOf = (
  lifter: SeededLifter,
  unit: ProgramUnit = '[lb_av]',
  startingLoads: Readonly<Record<string, Load.Type>> = unit === 'kg'
    ? STARTING_LOADS_IN_KILOGRAMS
    : StrongLifts5x5.STARTING_LOADS
): readonly ExerciseRequest.Type[] =>
  made(
    ExerciseRequest.makeForEachExercise({
      subject: subjectOf(lifter),
      trainingPlanDefinition: trainingPlanDefinitionOf(lifter, unit),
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
    ...(lifter.birthDate === undefined ? {} : { birthDate: lifter.birthDate }),
  })
}

/**
 * Seed a lifter who has just started StrongLifts 5×5, so day A is due:
 * `withoutRequestAt` leaves out their request at that exercise,
 * `startingLoads` starts them elsewhere than the program's starting loads,
 * `inKilograms` has them run the program in kilograms, and
 * `withoutProgram` leaves the program itself off the server, with their
 * requests still naming it.
 */
const seedStartedLifter = (
  liftersOn: LiftersServer,
  lifter: SeededLifter,
  {
    withoutRequestAt,
    startingLoads,
    inKilograms = false,
    withoutProgram = false,
  }: {
    readonly withoutRequestAt?: string
    readonly startingLoads?: Readonly<Record<string, Load.Type>>
    readonly inKilograms?: boolean
    readonly withoutProgram?: boolean
  } = {}
): void => {
  const unit = inKilograms ? 'kg' : '[lb_av]'
  seedPatient(liftersOn, lifter)
  if (!withoutProgram) {
    liftersOn.seed(trainingPlanDefinitionOf(lifter, unit))
  }
  for (const exerciseRequest of startingExerciseRequestsOf(lifter, unit, startingLoads)) {
    if (ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) !== withoutRequestAt) {
      liftersOn.seed(exerciseRequest)
    }
  }
}

/**
 * Seed a started lifter's day A, on Sep 2, performed with no set entered,
 * which holds every load: day B is then due.
 */
const seedDayAWithNoSets = (liftersOn: LiftersServer, lifter: SeededLifter): void => {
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
      setsByExerciseId: {},
      mintId: (idToMint) => `${idToMint.resourceType}-${lifter.patientId}-0`,
    })
  )
  liftersOn.seed(submitted.workoutProcedure)
}

/** Seed a lifter one workout into StrongLifts 5×5, so day B is due ({@link seedDayAWithNoSets}). */
const seedLifterDueDayB = (liftersOn: LiftersServer, lifter: SeededLifter): void => {
  seedStartedLifter(liftersOn, lifter)
  seedDayAWithNoSets(liftersOn, lifter)
}

export {
  ADA,
  GRACE,
  liftersServer,
  type LiftersServer,
  MARY,
  seedDayAWithNoSets,
  seedLifterDueDayB,
  seedPatient,
  seedStartedLifter,
}
