import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import { FinishedWorkout, Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { idArbitrary, sessionArbitrary, wireText } from './session-arbitrary.ts'
import {
  lastWorkoutsOf,
  play,
  pressesWithSetsStartedArbitrary,
  pressesWithWarmUpsArbitrary,
  STARTED_AT,
} from './workouts-model.ts'

// The two ends of the finished workout's wire, tested together: the bytes
// finished_workout_wire_encode writes are fed to watch-lifts-core-js's
// FinishedWorkout.decodeWatchMessage, and the bytes
// FinishedWorkout.toReceivedMessage writes to
// finished_workout_received_wire_decode, through workouts-driver.c. The
// layout is read from the driver's wire-sizes step, never copied here.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver

let sizes: {
  readonly wireSize: number
  readonly wireVersion: number
  readonly receivedWireSize: number
  readonly outboxSize: number
  readonly exerciseSize: number
  readonly offsetOfSessionId: number
  readonly offsetOfLifter: number
  readonly offsetOfStartedAt: number
  readonly offsetOfEndedAt: number
  readonly offsetOfExercises: number
  readonly offsetOfSetTimes: number
  readonly exerciseSetTimesSize: number
  readonly heartRatePeriodSeconds: number
  readonly maxHeartRateSamples: number
  readonly offsetOfWarmUps: number
  readonly warmUpSize: number
}

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-finished-workout-wire',
    sources: [
      join(packageDir, 'test/workouts-driver.c'),
      join(packageDir, 'src/c/finished-workout-wire.c'),
      join(packageDir, 'src/c/rest.c'),
      join(packageDir, 'src/c/heart-rate-trace.c'),
      join(packageDir, 'src/c/workouts.c'),
      join(packageDir, 'src/c/workouts-persisted.c'),
      join(packageDir, 'src/c/workouts-text.c'),
      join(packageDir, 'src/c/session-text.c'),
      join(packageDir, 'src/c/session-wire.c'),
      join(packageDir, 'src/c/session.c'),
    ],
  })
  const [
    wireSize = 0,
    wireVersion = 0,
    receivedWireSize = 0,
    outboxSize = 0,
    exerciseSize = 0,
    offsetOfSessionId = 0,
    offsetOfLifter = 0,
    offsetOfStartedAt = 0,
    offsetOfEndedAt = 0,
    offsetOfExercises = 0,
    offsetOfSetTimes = 0,
    exerciseSetTimesSize = 0,
    heartRatePeriodSeconds = 0,
    maxHeartRateSamples = 0,
    offsetOfWarmUps = 0,
    warmUpSize = 0,
  ] = runScenario(SESSION, ['wire-sizes'])[0]?.split(' ').map(Number) ?? []
  sizes = {
    wireSize,
    wireVersion,
    receivedWireSize,
    outboxSize,
    exerciseSize,
    offsetOfSessionId,
    offsetOfLifter,
    offsetOfStartedAt,
    offsetOfEndedAt,
    offsetOfExercises,
    offsetOfSetTimes,
    exerciseSetTimesSize,
    heartRatePeriodSeconds,
    maxHeartRateSamples,
    offsetOfWarmUps,
    warmUpSize,
  }
})

afterAll(() => {
  driver.dispose()
})

/** Runs `steps` on workouts of `session` that begin reset, and returns each step's output. */
const runScenario = (session: Session.Type, steps: ReadonlyArray<string>): ReadonlyArray<string> =>
  driver.run(`${wireText(session)} | ${steps.join('; ')}`).split('; ')

const bytesOfText = (text: string): ReadonlyArray<number> => text.split(' ').map(Number)

const SESSION: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Salk' }, { name: 'Curie' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 2, reps: 5 },
        { load: 65, sets: 2, reps: 5 },
      ],
    },
    {
      exerciseId: 'deadlift',
      name: 'Deadlift',
      planned: [{ load: 85, sets: 1, reps: 5 }, null],
    },
  ],
}

/**
 * Salk 5 and 4 at Squat and 5 at Deadlift; Curie 5 and 0 at Squat. Salk's
 * first took 40 seconds and Curie's first the longest a set is timed; the
 * rest were entered after the fact.
 */
const SESSION_ENTERED: ReadonlyArray<string> = [
  `start ${STARTED_AT}`,
  `start-set ${STARTED_AT + 20}`,
  `enter 5 ${STARTED_AT + 60}`,
  `start-set ${STARTED_AT + 65}`,
  `enter 5 ${STARTED_AT + 320}`,
  `enter 4 ${STARTED_AT + 380}`,
  `enter 0 ${STARTED_AT + 440}`,
  `enter 5 ${STARTED_AT + 500}`,
  'finish',
]

/** The reps the driver's `entered-reps` step words: each number, with nothing for a dash, "sat out" or "not in workout". */
const setRepsOfEnteredRepsText = (text: string): ReadonlyArray<number> =>
  text
    .split(' ')
    .filter((word) => /^\d+$/.test(word))
    .map(Number)

describe('the sizes', () => {
  it("should be the phone's, number for number", () => {
    expect({
      wireSize: sizes.wireSize,
      receivedWireSize: sizes.receivedWireSize,
      exerciseSize: sizes.exerciseSize,
    }).toEqual({
      wireSize: FinishedWorkout.WIRE_BYTES_BY_VERSION[sizes.wireVersion],
      receivedWireSize: FinishedWorkout.RECEIVED_WIRE_BYTES,
      exerciseSize: 1 + Session.MAX_SETS,
    })
  })

  it('should open an outbox that fits the FinishedWorkout message', () => {
    expect(sizes.outboxSize).toBeGreaterThanOrEqual(1 + 7 + sizes.wireSize)
  })
})

describe('finished_workout_wire_encode', () => {
  it("should write what the phone decodes to each lifter's workout", () => {
    const results = runScenario(SESSION, [
      ...SESSION_ENTERED,
      'finished-workout 0',
      'finished-workout 1',
    ])

    const [salk = '', curie = ''] = results.slice(-2)
    expect([
      FinishedWorkout.decodeWatchMessage(bytesOfText(salk)),
      FinishedWorkout.decodeWatchMessage(bytesOfText(curie)),
    ]).toEqual([
      {
        sessionId: SESSION.id,
        lifterIndex: 0,
        startedAt: STARTED_AT,
        endedAt: STARTED_AT + 500,
        setRepsByExerciseIndex: [[5, 4], [5], [], [], [], []],
        setTimesByExerciseIndex: [
          [
            { enteredAt: STARTED_AT + 60, tookSeconds: 40 },
            { enteredAt: STARTED_AT + 380, tookSeconds: null },
          ],
          [{ enteredAt: STARTED_AT + 500, tookSeconds: null }],
          [],
          [],
          [],
          [],
        ],
        warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
        heartRate: null,
      },
      {
        sessionId: SESSION.id,
        lifterIndex: 1,
        startedAt: STARTED_AT,
        endedAt: STARTED_AT + 500,
        setRepsByExerciseIndex: [[5, 0], [], [], [], [], []],
        setTimesByExerciseIndex: [
          [
            { enteredAt: STARTED_AT + 320, tookSeconds: 255 },
            { enteredAt: STARTED_AT + 440, tookSeconds: null },
          ],
          [],
          [],
          [],
          [],
          [],
        ],
        warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
        heartRate: null,
      },
    ])
  })

  it('should lay the workout out as finished-workout-wire.h says, zeros past what it holds', () => {
    const [bytesText = ''] = runScenario(SESSION, [...SESSION_ENTERED, 'finished-workout 0']).slice(
      -1
    )
    const bytes = bytesOfText(bytesText)

    const squat = sizes.offsetOfExercises
    const deadlift = squat + sizes.exerciseSize
    const squatTimes = sizes.offsetOfSetTimes
    const deadliftTimes = squatTimes + sizes.exerciseSetTimesSize
    expect({
      length: bytes.length,
      version: bytes[0],
      sessionId: bytes.slice(sizes.offsetOfSessionId, sizes.offsetOfLifter),
      lifter: bytes[sizes.offsetOfLifter],
      // Low byte first.
      startedAt: bytes.slice(sizes.offsetOfStartedAt, sizes.offsetOfEndedAt),
      endedAt: bytes.slice(sizes.offsetOfEndedAt, sizes.offsetOfExercises),
      squat: bytes.slice(squat, deadlift),
      deadlift: bytes.slice(deadlift, deadlift + sizes.exerciseSize),
      pastTheSession: bytes
        .slice(deadlift + sizes.exerciseSize, squatTimes)
        .every((byte) => byte === 0),
      // Low byte first, then how long it took.
      squatTimes: bytes.slice(squatTimes, deadliftTimes),
      deadliftTimes: bytes.slice(deadliftTimes, deadliftTimes + sizes.exerciseSetTimesSize),
      timesPastTheSession: bytes
        .slice(deadliftTimes + sizes.exerciseSetTimesSize, sizes.offsetOfWarmUps)
        .every((byte) => byte === 0),
      // Nobody warmed up.
      warmUps: bytes
        .slice(sizes.offsetOfWarmUps, sizes.offsetOfWarmUps + 6 * sizes.warmUpSize)
        .every((byte) => byte === 0),
      // The seconds between samples, then how many: nothing was read.
      heartRate: bytes.slice(-3),
    }).toEqual({
      length: sizes.wireSize,
      version: sizes.wireVersion,
      sessionId: Session.bytesOfId(SESSION.id),
      lifter: 0,
      startedAt: [0x00, 0xd2, 0x49, 0x6b],
      endedAt: [0xf4, 0xd3, 0x49, 0x6b],
      squat: [2, 5, 4, 0, 0, 0, 0, 0, 0],
      deadlift: [1, 5, 0, 0, 0, 0, 0, 0, 0],
      pastTheSession: true,
      squatTimes: [60, 0, 40, 0x7c, 0x01, 0, ...Array.from({ length: 18 }, () => 0)],
      deadliftTimes: [0xf4, 0x01, 0, ...Array.from({ length: 21 }, () => 0)],
      timesPastTheSession: true,
      warmUps: true,
      heartRate: [sizes.heartRatePeriodSeconds, 0, 0],
    })
  })

  it('should write, for any session and any sets entered, the workout the phone decodes: the id, the lifter, its start and end and the reps of every set', () => {
    const entriesArbitrary = fc.array(
      fc.record({
        repsShort: fc.oneof(
          { weight: 2, arbitrary: fc.constant(0) },
          { weight: 1, arbitrary: fc.nat({ max: 99 }) }
        ),
        secondsLater: fc.integer({ min: 1, max: 400 }),
      }),
      { minLength: 1, maxLength: 96 }
    )
    fc.assert(
      fc.property(sessionArbitrary, entriesArbitrary, (session, entries) => {
        let now = STARTED_AT
        const enterSteps = entries.map(({ repsShort, secondsLater }) => {
          now += secondsLater
          return `enter-short ${repsShort} ${now}`
        })
        const exerciseIndexes = session.exercises.map((_, exerciseIndex) => exerciseIndex)

        for (const lifterIndex of session.lifters.keys()) {
          const results = runScenario(session, [
            `start ${STARTED_AT}`,
            ...enterSteps,
            'finish',
            'ended-at',
            ...exerciseIndexes.map(
              (exerciseIndex) => `entered-reps ${exerciseIndex} ${lifterIndex}`
            ),
            `finished-workout ${lifterIndex}`,
          ])

          const [endedAt = '', ...enteredRepsThenBytes] = results.slice(-2 - exerciseIndexes.length)
          const enteredReps = enteredRepsThenBytes.slice(0, -1)
          const bytesText = enteredRepsThenBytes.at(-1) ?? ''
          const noSets = Array.from(
            { length: Session.MAX_EXERCISES - exerciseIndexes.length },
            () => []
          )
          expect(FinishedWorkout.decodeWatchMessage(bytesOfText(bytesText))).toMatchObject({
            sessionId: session.id,
            lifterIndex,
            startedAt: STARTED_AT,
            endedAt: Number(endedAt),
            setRepsByExerciseIndex: [...enteredReps.map(setRepsOfEnteredRepsText), ...noSets],
          })
        }
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })
})

describe('finished_workout_wire_encode, of exercises done in any order and entries changed since', () => {
  it('should write the sets by the exercise index, without the middle one taken back, each with its own time, ending at the latest set', () => {
    // Arrange: Deadlift first, then Squat, Salk's first set there taken back
    // and Curie's corrected. Each of the two left took 30 seconds.
    const results = runScenario(SESSION, [
      `start ${STARTED_AT}`,
      `choose 1 ${STARTED_AT}`,
      `enter 5 ${STARTED_AT + 60}`,
      `enter 3 ${STARTED_AT + 120}`,
      `start-set ${STARTED_AT + 150}`,
      `enter 5 ${STARTED_AT + 180}`,
      `start-set ${STARTED_AT + 210}`,
      `enter 4 ${STARTED_AT + 240}`,
      `change-reps 0 1 0 180 2 ${STARTED_AT + 250}`,
      `take-back-set 0 0 0 120 ${STARTED_AT + 260}`,
      'finish',
      'finished-workout 0',
      'finished-workout 1',
    ])

    // Act
    const [salk = '', curie = ''] = results.slice(-2)
    const decoded = [salk, curie].map((bytes) =>
      FinishedWorkout.decodeWatchMessage(bytesOfText(bytes))
    )

    // Assert
    expect(decoded).toMatchObject([
      {
        endedAt: STARTED_AT + 240,
        setRepsByExerciseIndex: [[4], [5], [], [], [], []],
        setTimesByExerciseIndex: [
          [{ enteredAt: STARTED_AT + 240, tookSeconds: 30 }],
          [{ enteredAt: STARTED_AT + 60, tookSeconds: null }],
          [],
          [],
          [],
          [],
        ],
        warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
        heartRate: null,
      },
      {
        endedAt: STARTED_AT + 240,
        setRepsByExerciseIndex: [[2], [], [], [], [], []],
        setTimesByExerciseIndex: [
          [{ enteredAt: STARTED_AT + 180, tookSeconds: 30 }],
          [],
          [],
          [],
          [],
          [],
        ],
        warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
        heartRate: null,
      },
    ])
  })

  it('should write, after any presses, the sets standing in the order each lifter made them, each with its own time, and each timed warm-up', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithWarmUpsArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)
        const { entries } = lastWorkoutsOf(played)
        const sets = entries.filter((entry) => entry.kind === 'set')
        const warmUps = entries.flatMap((entry) => (entry.kind === 'warm-up' ? [entry] : []))
        fc.pre(sets.length > 0)

        // Act
        const results = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'finish',
          ...session.lifters.map((_, lifterIndex) => `finished-workout ${lifterIndex}`),
        ])

        // Assert
        expect(
          results
            .slice(-session.lifters.length)
            .map((bytes) => FinishedWorkout.decodeWatchMessage(bytesOfText(bytes)))
        ).toEqual(
          session.lifters.map((_, lifterIndex) => ({
            sessionId: session.id,
            lifterIndex,
            startedAt: STARTED_AT,
            endedAt: STARTED_AT + (sets.at(-1)?.enteredAfterSeconds ?? 0),
            setRepsByExerciseIndex: Array.from({ length: Session.MAX_EXERCISES }, (__, exercise) =>
              sets
                .filter((set) => set.exercise === exercise && set.lifter === lifterIndex)
                .map(({ reps }) => reps)
            ),
            setTimesByExerciseIndex: Array.from({ length: Session.MAX_EXERCISES }, (__, exercise) =>
              sets
                .filter((set) => set.exercise === exercise && set.lifter === lifterIndex)
                .map(({ enteredAfterSeconds, tookSeconds }) => ({
                  enteredAt: STARTED_AT + enteredAfterSeconds,
                  tookSeconds: tookSeconds === 0 ? null : tookSeconds,
                }))
            ),
            warmUpTimesByExerciseIndex: Array.from(
              { length: Session.MAX_EXERCISES },
              (__, exercise) => {
                const warmUp = warmUps.find(
                  (entry) =>
                    entry.exercise === exercise &&
                    entry.lifter === lifterIndex &&
                    entry.tookSeconds > 0
                )
                return warmUp === undefined
                  ? null
                  : {
                      enteredAt: STARTED_AT + warmUp.enteredAfterSeconds,
                      tookSeconds: warmUp.tookSeconds,
                    }
              }
            ),
            heartRate: null,
          }))
        )
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('finished_workout_wire_encode, of a warm-up', () => {
  it('should write a timed warm-up by its exercise, after the times of the sets, and none not timed', () => {
    const [salk = '', curie = ''] = runScenario(SESSION, [
      `start ${STARTED_AT}`,
      `start-warm-up-of 0 ${STARTED_AT}`,
      `enter-warm-up ${STARTED_AT + 300}`,
      `start-warm-up-of 1 ${STARTED_AT + 300}`,
      `enter-warm-up ${STARTED_AT + 302}`,
      `enter 5 ${STARTED_AT + 360}`,
      'finish',
      'finished-workout 0',
      'finished-workout 1',
    ]).slice(-2)

    const salkBytes = bytesOfText(salk)
    expect(
      salkBytes.slice(sizes.offsetOfWarmUps, sizes.offsetOfWarmUps + sizes.warmUpSize)
    ).toEqual(
      // Entered 300 seconds in, 44 + 256, after 300 seconds.
      [44, 1, 44, 1]
    )
    expect(
      [salk, curie].map(
        (bytes) =>
          FinishedWorkout.decodeWatchMessage(bytesOfText(bytes))?.warmUpTimesByExerciseIndex
      )
    ).toEqual([
      [{ enteredAt: STARTED_AT + 300, tookSeconds: 300 }, null, null, null, null, null],
      [null, null, null, null, null, null],
    ])
  })
})

describe('finished_workout_wire_encode, of a heart rate', () => {
  const heartRatesOf = (steps: ReadonlyArray<string>): ReadonlyArray<unknown> =>
    runScenario(SESSION, [...SESSION_ENTERED, ...steps, 'finished-workout 0', 'finished-workout 1'])
      .slice(-2)
      .map((bytes) => FinishedWorkout.decodeWatchMessage(bytesOfText(bytes))?.heartRate)

  it('should write each lifter the readings taken while they had the watch on, and never the other’s', () => {
    // Salk, no reading at 10 seconds, then Curie takes the watch.
    expect(
      heartRatesOf([
        `heart-rate 0 90 ${STARTED_AT}`,
        `heart-rate 0 95 ${STARTED_AT + 6}`,
        `heart-rate 0 104 ${STARTED_AT + 15}`,
        `heart-rate 1 120 ${STARTED_AT + 20}`,
      ])
    ).toEqual([
      { everySeconds: sizes.heartRatePeriodSeconds, samplesHex: '5a5f0068' },
      { everySeconds: sizes.heartRatePeriodSeconds, samplesHex: '0000000078' },
    ])
  })

  it('should write the latest reading of a sample, and none after the last set', () => {
    expect(
      heartRatesOf([
        `heart-rate 0 90 ${STARTED_AT + 1}`,
        `heart-rate 0 91 ${STARTED_AT + 4}`,
        `heart-rate 0 140 ${STARTED_AT + 505}`,
      ])
    ).toEqual([{ everySeconds: sizes.heartRatePeriodSeconds, samplesHex: '5b' }, null])
  })

  it('should refuse no reading, one before the start or before the last kept, and one past the room there is', () => {
    const roomSeconds = sizes.maxHeartRateSamples * sizes.heartRatePeriodSeconds

    expect(
      runScenario(SESSION, [
        `start ${STARTED_AT}`,
        `heart-rate 0 0 ${STARTED_AT}`,
        `heart-rate 0 256 ${STARTED_AT}`,
        `heart-rate 0 90 ${STARTED_AT - 1}`,
        `heart-rate 0 90 ${STARTED_AT + 60}`,
        `heart-rate 0 90 ${STARTED_AT + 50}`,
        `heart-rate 0 90 ${STARTED_AT + roomSeconds - 1}`,
        `heart-rate 0 90 ${STARTED_AT + roomSeconds}`,
      ])
    ).toEqual(['started', 'refused', 'refused', 'refused', 'kept', 'refused', 'kept', 'refused'])
  })

  it('should leave the heart rate out, and keep the sets, where there is no room for it', () => {
    const [withRoom = '', without = ''] = runScenario(SESSION, [
      ...SESSION_ENTERED,
      `heart-rate 0 90 ${STARTED_AT}`,
      `heart-rate 0 91 ${STARTED_AT + 5}`,
      'finished-workout 0 2',
      'finished-workout 0 1',
    ])
      .slice(-2)
      .map((bytes) => JSON.stringify(FinishedWorkout.decodeWatchMessage(bytesOfText(bytes))))

    expect(withRoom).toContain('"samplesHex":"5a5b"')
    expect(without).toBe(withRoom.replace(/"heartRate":\{.*?\}/, '"heartRate":null'))
  })

  it('should write as many readings as the watch keeps, within the bytes the phone’s count can say', () => {
    const lastSampleAt = (sizes.maxHeartRateSamples - 1) * sizes.heartRatePeriodSeconds
    const bytes = bytesOfText(
      runScenario(SESSION, [
        `start ${STARTED_AT}`,
        `heart-rate 0 90 ${STARTED_AT + lastSampleAt}`,
        `enter 5 ${STARTED_AT + lastSampleAt + 1}`,
        'finish',
        'finished-workout 0',
      ]).at(-1) ?? ''
    )

    expect(bytes).toHaveLength(sizes.wireSize + sizes.maxHeartRateSamples)
    expect(FinishedWorkout.decodeWatchMessage(bytes)?.heartRate?.samplesHex).toMatch(/^(00)+5a$/)
  })
})

describe('the time of a set', () => {
  it('should lie within the workout and overlap no other set of either lifter, whatever the clock was set to', () => {
    fc.assert(
      fc.property(sessionArbitrary, pressesWithSetsStartedArbitrary, (session, presses) => {
        // Arrange
        const played = play(session, presses)
        fc.pre(lastWorkoutsOf(played).entries.some(({ kind }) => kind === 'set'))

        // Act
        const workouts = runScenario(session, [
          `start ${STARTED_AT}`,
          ...played.map(({ step }) => step),
          'finish',
          ...session.lifters.map((_, lifterIndex) => `finished-workout ${lifterIndex}`),
        ])
          .slice(-session.lifters.length)
          .map((bytes) => FinishedWorkout.decodeWatchMessage(bytesOfText(bytes)))

        // Assert: end to end, each set's own seconds between the entries around it.
        const setTimes = workouts
          .flatMap((workout) => workout?.setTimesByExerciseIndex.flat() ?? [])
          .flatMap((setTime) => (setTime === null ? [] : [setTime]))
          .toSorted((one, other) => one.enteredAt - other.enteredAt)
        const moments = setTimes.flatMap(({ enteredAt, tookSeconds }) => [
          enteredAt - (tookSeconds ?? 0),
          enteredAt,
        ])
        expect(moments).toEqual(moments.toSorted((one, other) => one - other))
        expect(new Set(setTimes.map(({ enteredAt }) => enteredAt)).size).toBe(setTimes.length)
        expect(moments[0]).toBeGreaterThanOrEqual(STARTED_AT)
        expect(moments.at(-1)).toBe(workouts[0]?.endedAt)
      }),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })
})

describe('FinishedWorkout.decodeWatchMessage', () => {
  const encoded = (): ReadonlyArray<number> =>
    bytesOfText(runScenario(SESSION, [...SESSION_ENTERED, 'finished-workout 0']).at(-1) ?? '')
  const withByte = (offset: number, value: number): ReadonlyArray<number> =>
    encoded().map((byte, index) => (index === offset ? value : byte))

  it('should refuse another length, a version after, and a lifter, set count or reps past its cap', () => {
    expect([
      FinishedWorkout.decodeWatchMessage(encoded().slice(1)),
      FinishedWorkout.decodeWatchMessage([...encoded(), 0]),
      FinishedWorkout.decodeWatchMessage(withByte(0, sizes.wireVersion + 1)),
      FinishedWorkout.decodeWatchMessage(withByte(sizes.offsetOfLifter, Session.MAX_LIFTERS)),
      FinishedWorkout.decodeWatchMessage(withByte(sizes.offsetOfExercises, Session.MAX_SETS + 1)),
      FinishedWorkout.decodeWatchMessage(
        withByte(sizes.offsetOfExercises + 1, Session.MAX_REPS + 1)
      ),
    ]).toEqual([null, null, null, null, null, null])
    // The same bytes untouched decode.
    expect(FinishedWorkout.decodeWatchMessage(encoded())).not.toBeNull()
  })

  it.each([
    ['nothing', undefined],
    ['text', 'not bytes'],
    ['numbers that are no bytes', Array.from({ length: 216 }, () => 256)],
  ])('should refuse %s', (_, payload) => {
    expect(FinishedWorkout.decodeWatchMessage(payload)).toBeNull()
  })
})

describe('finished_workout_received_wire_decode', () => {
  it("should read the phone's answer for each lifter of any session", () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        const results = runScenario(
          session,
          [...session.lifters.keys()].map(
            (lifterIndex) =>
              `decode-received ${FinishedWorkout.toReceivedMessage({ sessionId: session.id, lifterIndex }).FinishedWorkoutReceived.join(' ')}`
          )
        )

        expect(results).toEqual([...session.lifters.keys()].map(String))
      }),
      { numRuns: numRunsFor({ base: 40 }) }
    )
  })

  it("should refuse an answer under another session's id", () => {
    fc.assert(
      fc.property(idArbitrary, (otherId) => {
        fc.pre(otherId !== SESSION.id)
        const answer = FinishedWorkout.toReceivedMessage({ sessionId: otherId, lifterIndex: 0 })

        expect(
          runScenario(SESSION, [`decode-received ${answer.FinishedWorkoutReceived.join(' ')}`])
        ).toEqual(['rejected'])
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })

  it('should refuse an answer for a lifter the session lacks, and one of another length', () => {
    const alone: Session.Type = {
      ...SESSION,
      lifters: [{ name: 'Salk' }],
      exercises: [
        { exerciseId: 'squat', name: 'Squat', planned: [{ load: 60, sets: 2, reps: 5 }] },
      ],
    }
    const forSecondLifter = FinishedWorkout.toReceivedMessage({
      sessionId: alone.id,
      lifterIndex: 1,
    }).FinishedWorkoutReceived
    const forFirstLifter = FinishedWorkout.toReceivedMessage({
      sessionId: alone.id,
      lifterIndex: 0,
    }).FinishedWorkoutReceived

    expect(
      runScenario(alone, [
        `decode-received ${forSecondLifter.join(' ')}`,
        `decode-received ${forFirstLifter.slice(0, -1).join(' ')}`,
        `decode-received ${[...forFirstLifter, 0].join(' ')}`,
        `decode-received ${forFirstLifter.join(' ')}`,
      ])
    ).toEqual(['rejected', 'rejected', 'rejected', '0'])
  })
})
