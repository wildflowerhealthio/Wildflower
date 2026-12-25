import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildHostCDriver,
  type HostCDriver,
  numRunsFor,
} from '@wildflowerhealthio/kitchen-sink/test'
import { Session } from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import * as fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'

import { sessionArbitrary } from './session-arbitrary.ts'

// session-wire.c decodes the session the phone sends, and watch-lifts-core-js's
// Session.toWatchMessage encodes it. The watch side needs no SDK to test:
// buildHostCDriver compiles it with the host C compiler under the sanitizers,
// driven through session-wire-driver.c, and these tests feed it the phone's
// bytes to hold the two sides of the wire, and their caps, together.
const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..')

let driver: HostCDriver
/** The caps and layout session.h and session-wire.h set, read from the driver in beforeAll. */
let sizes: {
  readonly wireSize: number
  readonly wireVersion: number
  readonly maxLifters: number
  readonly maxExercises: number
  readonly maxSets: number
  readonly maxReps: number
  readonly lifterNameSize: number
  readonly exerciseNameSize: number
  readonly idSize: number
  readonly maxLoadHalves: number
  readonly inboxSize: number
  readonly unitPound: number
  readonly unitKilogram: number
}

/** Where session-wire.h lays each part of the message, read from the driver in beforeAll. */
let layout: {
  readonly exerciseSize: number
  readonly offsetOfUnit: number
  readonly offsetOfBar: number
  readonly offsetOfLifterCount: number
  readonly offsetOfExerciseCount: number
  readonly offsetOfLifterNames: number
  readonly offsetOfExercises: number
}

beforeAll(() => {
  driver = buildHostCDriver({
    name: 'watch-lifts-session-wire',
    sources: [
      join(packageDir, 'test/session-wire-driver.c'),
      join(packageDir, 'src/c/session-wire.c'),
    ],
  })
  const [
    wireSize = 0,
    wireVersion = 0,
    maxLifters = 0,
    maxExercises = 0,
    maxSets = 0,
    maxReps = 0,
    lifterNameSize = 0,
    exerciseNameSize = 0,
    idSize = 0,
    maxLoadHalves = 0,
    inboxSize = 0,
    unitPound = -1,
    unitKilogram = -1,
    exerciseSize = 0,
    offsetOfUnit = 0,
    offsetOfBar = 0,
    offsetOfLifterCount = 0,
    offsetOfExerciseCount = 0,
    offsetOfLifterNames = 0,
    offsetOfExercises = 0,
  ] = driver.run('sizes').split(' ').map(Number)
  sizes = {
    wireSize,
    wireVersion,
    maxLifters,
    maxExercises,
    maxSets,
    maxReps,
    lifterNameSize,
    exerciseNameSize,
    idSize,
    maxLoadHalves,
    inboxSize,
    unitPound,
    unitKilogram,
  }
  layout = {
    exerciseSize,
    offsetOfUnit,
    offsetOfBar,
    offsetOfLifterCount,
    offsetOfExerciseCount,
    offsetOfLifterNames,
    offsetOfExercises,
  }
})

afterAll(() => {
  driver.dispose()
})

const decode = (bytes: ReadonlyArray<number>): string => driver.run(['decode', ...bytes].join(' '))

const recode = (bytes: ReadonlyArray<number>): string => driver.run(['recode', ...bytes].join(' '))

/** What the driver prints for a message the decode refused, having left its out alone. */
const REJECTED = 'rejected untouched'

const utf8 = (text: string): ReadonlyArray<number> => [...new TextEncoder().encode(text)]

/** What the driver prints for `session` decoded: the phone's own session, in the watch's terms. */
const decoded = (session: Session.Type): string =>
  `ok ${JSON.stringify({
    id: (session.id.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)),
    unit: session.unit === 'kg' ? sizes.unitKilogram : sizes.unitPound,
    barHalves: session.barWeight * 2,
    lifterNames: session.lifters.map(({ name }) => utf8(name)),
    exercises: session.exercises.map(({ name, planned }) => ({
      name: utf8(name),
      planned: planned.map((plannedExercise) =>
        plannedExercise === null
          ? [0, 0, 0]
          : [plannedExercise.load * 2, plannedExercise.sets, plannedExercise.reps]
      ),
    })),
  })}`

const bytesOf = (session: Session.Type): Array<number> => [
  ...Session.toWatchMessage(session).Session,
]

/** `bytes` with `changed` written from `offset`. */
const withBytesAt = (
  bytes: ReadonlyArray<number>,
  offset: number,
  changed: ReadonlyArray<number>
): ReadonlyArray<number> => bytes.map((byte, index) => changed[index - offset] ?? byte)

/** Where lifter's load, sets and reps at exercise start: after the exercise's name. */
const offsetOfPlanned = (exercise: number, lifter: number): number =>
  layout.offsetOfExercises + exercise * layout.exerciseSize + sizes.exerciseNameSize + 4 * lifter

const RUTH_AND_CHLOE: Session.Type = {
  id: '0123456789abcdef',
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 5, reps: 5 },
        { load: 62.5, sets: 5, reps: 5 },
      ],
    },
    {
      exerciseId: 'deadlift',
      name: 'Deadlift',
      planned: [{ load: 85, sets: 1, reps: 5 }, null],
    },
  ],
}

describe('the caps', () => {
  it("should be the phone's, number for number", () => {
    const { inboxSize: _, ...caps } = sizes
    expect(caps).toEqual({
      wireSize: Session.WIRE_BYTES,
      wireVersion: Session.WIRE_VERSION,
      maxLifters: Session.MAX_LIFTERS,
      maxExercises: Session.MAX_EXERCISES,
      maxSets: Session.MAX_SETS,
      maxReps: Session.MAX_REPS,
      // The watch's sizes count the NUL.
      lifterNameSize: Session.LIFTER_NAME_BYTES + 1,
      exerciseNameSize: Session.EXERCISE_NAME_BYTES + 1,
      idSize: Session.ID_BYTES,
      maxLoadHalves: Session.MAX_LOAD * 2,
      unitPound: 0,
      unitKilogram: 1,
    })
  })

  // dict_calc_buffer_size's formula: a 1-byte dictionary header, then per
  // tuple a 7-byte header and its value.
  it('should open an inbox that fits the Session message', () => {
    expect(sizes.inboxSize).toBeGreaterThanOrEqual(1 + 7 + Session.WIRE_BYTES)
  })
})

describe('session_wire_decode', () => {
  it("should decode any session the phone sends to the phone's own session", () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        expect(decode(bytesOf(session))).toBe(decoded(session))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should decode two lifters, a half pound, and an exercise only one of them has', () => {
    expect(decode(bytesOf(RUTH_AND_CHLOE))).toBe(
      'ok {"id":[1,35,69,103,137,171,205,239],"unit":0,"barHalves":90,' +
        '"lifterNames":[[82,117,116,104],[67,104,108,111,101]],"exercises":[' +
        '{"name":[83,113,117,97,116],"planned":[[120,5,5],[125,5,5]]},' +
        '{"name":[68,101,97,100,108,105,102,116],"planned":[[170,1,5],[0,0,0]]}]}'
    )
  })

  it('should decode the names the phone cut to fit, whole characters only', () => {
    // Arrange: both names are longer than the watch holds.
    const session: Session.Type = {
      ...RUTH_AND_CHLOE,
      lifters: [{ name: 'Maximilianéa' }, { name: 'Bartholomew the Second' }],
      exercises: [
        {
          exerciseId: 'x',
          name: 'Barbell Hip Thrusts, paused',
          planned: [{ load: 60, sets: 5, reps: 5 }, null],
        },
      ],
    }

    // Act
    const result = decode(bytesOf(session))

    // Assert
    expect(result).toBe(
      decoded({
        ...session,
        lifters: [{ name: 'Maximilian' }, { name: 'Bartholomew' }],
        exercises: [
          {
            exerciseId: 'x',
            name: 'Barbell Hip Thrusts',
            planned: [{ load: 60, sets: 5, reps: 5 }, null],
          },
        ],
      })
    )
  })

  it('should reject a message of any other length, leaving the session alone', () => {
    fc.assert(
      fc.property(fc.array(fc.nat({ max: 255 }), { maxLength: 300 }), (bytes) => {
        fc.pre(bytes.length !== sizes.wireSize)
        expect(decode(bytes)).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should reject a session cut short or run long by a byte', () => {
    const bytes = bytesOf(RUTH_AND_CHLOE)
    expect([decode(bytes.slice(0, -1)), decode([...bytes, 0])]).toEqual([REJECTED, REJECTED])
  })

  it('should reject another version', () => {
    fc.assert(
      fc.property(sessionArbitrary, fc.nat({ max: 255 }), (session, version) => {
        fc.pre(version !== sizes.wireVersion)
        expect(decode(withBytesAt(bytesOf(session), 0, [version]))).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('should reject a unit that is neither pounds nor kilograms', () => {
    fc.assert(
      fc.property(sessionArbitrary, fc.integer({ min: 2, max: 255 }), (session, unit) => {
        expect(decode(withBytesAt(bytesOf(session), layout.offsetOfUnit, [unit]))).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it.each([
    ['no lifter', 'offsetOfLifterCount', 0],
    ['a lifter too many', 'offsetOfLifterCount', Session.MAX_LIFTERS + 1],
    ['no exercise', 'offsetOfExerciseCount', 0],
    ['an exercise too many', 'offsetOfExerciseCount', Session.MAX_EXERCISES + 1],
  ] as const)('should reject %s', (_, countAt, count) => {
    expect(decode(withBytesAt(bytesOf(RUTH_AND_CHLOE), layout[countAt], [count]))).toBe(REJECTED)
  })

  it('should reject any count past its cap', () => {
    fc.assert(
      fc.property(
        sessionArbitrary,
        fc.constantFrom(
          ['offsetOfLifterCount', Session.MAX_LIFTERS] as const,
          ['offsetOfExerciseCount', Session.MAX_EXERCISES] as const
        ),
        fc.nat({ max: 255 }),
        (session, [countAt, cap], count) => {
          fc.pre(count > cap)
          expect(decode(withBytesAt(bytesOf(session), layout[countAt], [count]))).toBe(REJECTED)
        }
      ),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  const overMaxLoadArbitrary = fc.integer({ min: 2 * Session.MAX_LOAD + 1, max: 0xffff })

  it('should reject a bar heavier than the heaviest load', () => {
    fc.assert(
      fc.property(sessionArbitrary, overMaxLoadArbitrary, (session, halves) => {
        expect(
          decode(withBytesAt(bytesOf(session), layout.offsetOfBar, [halves & 0xff, halves >> 8]))
        ).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it("should reject a lifter's load, sets or reps past its cap", () => {
    fc.assert(
      fc.property(
        sessionArbitrary,
        fc.nat(),
        fc.nat(),
        fc.oneof(
          overMaxLoadArbitrary.map((halves) => ({ at: 0, bytes: [halves & 0xff, halves >> 8] })),
          fc
            .integer({ min: Session.MAX_SETS + 1, max: 255 })
            .map((sets) => ({ at: 2, bytes: [sets] })),
          fc
            .integer({ min: Session.MAX_REPS + 1, max: 255 })
            .map((reps) => ({ at: 3, bytes: [reps] }))
        ),
        (session, exerciseSeed, lifterSeed, { at, bytes }) => {
          const offset = offsetOfPlanned(
            exerciseSeed % session.exercises.length,
            lifterSeed % session.lifters.length
          )
          expect(decode(withBytesAt(bytesOf(session), offset + at, bytes))).toBe(REJECTED)
        }
      ),
      { numRuns: numRunsFor({ base: 60 }) }
    )
  })

  it("should reject a lifter's name with no NUL", () => {
    const name = Array.from({ length: sizes.lifterNameSize }, () => 0x41)
    expect(
      decode(
        withBytesAt(
          bytesOf(RUTH_AND_CHLOE),
          layout.offsetOfLifterNames + sizes.lifterNameSize,
          name
        )
      )
    ).toBe(REJECTED)
  })

  // Session.make sends sets of 1 to 99 reps.
  it('should reject sets of no reps', () => {
    fc.assert(
      fc.property(sessionArbitrary, fc.nat(), fc.nat(), (session, exerciseSeed, lifterSeed) => {
        const exercise = exerciseSeed % session.exercises.length
        const lifter = lifterSeed % session.lifters.length
        fc.pre(session.exercises[exercise]?.planned[lifter] != null)
        const noReps = withBytesAt(bytesOf(session), offsetOfPlanned(exercise, lifter) + 3, [0])
        expect(decode(noReps)).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it("should reject an exercise's name with no NUL", () => {
    const name = Array.from({ length: sizes.exerciseNameSize }, () => 0x41)
    expect(
      decode(
        withBytesAt(bytesOf(RUTH_AND_CHLOE), layout.offsetOfExercises + layout.exerciseSize, name)
      )
    ).toBe(REJECTED)
  })

  it('should reject an exercise no lifter has sets at', () => {
    fc.assert(
      fc.property(sessionArbitrary, fc.nat(), (session, exerciseSeed) => {
        const exercise = exerciseSeed % session.exercises.length
        const noSets = session.lifters.reduce<ReadonlyArray<number>>(
          (bytes, _, lifter) => withBytesAt(bytes, offsetOfPlanned(exercise, lifter) + 2, [0]),
          bytesOf(session)
        )
        expect(decode(noSets)).toBe(REJECTED)
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })

  it('should never read past the bytes or crash, whatever they are', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat({ max: 255 }), {
          minLength: Session.WIRE_BYTES,
          maxLength: Session.WIRE_BYTES,
        }),
        fc.boolean(),
        (bytes, withVersion) => {
          const message = withVersion ? withBytesAt(bytes, 0, [Session.WIRE_VERSION]) : bytes
          expect(decode(message)).toMatch(/^(ok \{|rejected untouched$)/)
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('session_wire_encode', () => {
  it('should write back the bytes the phone sent', () => {
    fc.assert(
      fc.property(sessionArbitrary, (session) => {
        const bytes = bytesOf(session)
        expect(recode(bytes)).toBe(bytes.join(' '))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should write zeros past the counts and past each NUL, whatever the bytes held there', () => {
    // Arrange: one lifter and one exercise, with every slot after them, and
    // the bytes after each name's NUL, filled.
    const session: Session.Type = {
      ...RUTH_AND_CHLOE,
      lifters: [{ name: 'Ruth' }],
      exercises: [{ exerciseId: 'x', name: 'Squat', planned: [{ load: 60, sets: 5, reps: 5 }] }],
    }
    const clean = bytesOf(session)
    const afterNul = [layout.offsetOfLifterNames + 5, layout.offsetOfExercises + 6]
    const pastCounts = [
      layout.offsetOfLifterNames + sizes.lifterNameSize,
      offsetOfPlanned(0, 1),
      layout.offsetOfExercises + layout.exerciseSize,
    ]
    const dirty = [...afterNul, ...pastCounts].reduce<ReadonlyArray<number>>(
      (bytes, offset) => withBytesAt(bytes, offset, [0x41, 0x42, 0x43]),
      clean
    )

    // Act
    const recoded = recode(dirty)

    // Assert
    expect(dirty).not.toEqual(clean)
    expect(recoded).toBe(clean.join(' '))
  })
})
