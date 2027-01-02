import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as FinishedWorkout from './finished-workout.ts'
import { phoneKeptArbitrary } from './phone-kept.test-helpers.ts'
import * as Session from './session.ts'

const sessionWithId = (id: string): Session.Type => ({
  id,
  unit: '[lb_av]',
  barWeight: 45,
  lifters: [{ name: 'Salk' }, { name: 'Curie' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [
        { load: 60, sets: 5, reps: 5 },
        { load: 65, sets: 5, reps: 5 },
      ],
    },
    { exerciseId: 'deadlift', name: 'Deadlift', planned: [{ load: 85, sets: 1, reps: 5 }, null] },
  ],
})

const MONDAY = sessionWithId('00000000000000a1')
const WEDNESDAY = sessionWithId('00000000000000a2')
const FRIDAY = sessionWithId('00000000000000a3')

const STARTED_AT = 1_800_000_000

/** Times for sets of `setReps`, a minute apart: each took 40 seconds but every second one, whose time isn't known. */
const setTimesFor = (
  setReps: ReadonlyArray<number>
): ReadonlyArray<FinishedWorkout.SetTime | null> =>
  setReps.map((_, setIndex) => ({
    enteredAt: STARTED_AT + 60 * (setIndex + 1),
    tookSeconds: setIndex % 2 === 0 ? 40 : null,
  }))

/** A lifter's workout of `session` as the watch's message decodes: a list of reps and one of times for each exercise the wire carries. */
const decodedWorkout = (
  session: Session.Type,
  lifterIndex: number,
  squatReps: ReadonlyArray<number> = [5, 5, 5, 5, 4]
): FinishedWorkout.Type => ({
  sessionId: session.id,
  lifterIndex,
  startedAt: STARTED_AT,
  endedAt: STARTED_AT + 2940,
  // Only the first lifter's planned workout has the deadlift.
  setRepsByExerciseIndex: [squatReps, lifterIndex === 0 ? [5] : [], [], [], [], []],
  setTimesByExerciseIndex: [
    setTimesFor(squatReps),
    setTimesFor(lifterIndex === 0 ? [5] : []),
    [],
    [],
    [],
    [],
  ],
  warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
  heartRate: { everySeconds: 5, samplesHex: '5a5f0068' },
})

/** `decoded` as the phone keeps it: a list of reps and one of times for each exercise of its session. */
const keptWorkout = (decoded: FinishedWorkout.Type): FinishedWorkout.Type => ({
  ...decoded,
  setRepsByExerciseIndex: decoded.setRepsByExerciseIndex.slice(0, 2),
  setTimesByExerciseIndex: decoded.setTimesByExerciseIndex.slice(0, 2),
  warmUpTimesByExerciseIndex: decoded.warmUpTimesByExerciseIndex.slice(0, 2),
})

const waitingOf = (
  session: Session.Type,
  decoded: FinishedWorkout.Type
): FinishedWorkout.Waiting => ({
  session,
  finishedWorkout: keptWorkout(decoded),
})

const keptAfterSending = (...sessions: ReadonlyArray<Session.Type>): FinishedWorkout.PhoneKept => ({
  sent: sessions,
  waiting: [],
  written: [],
})

/** `seconds` as four bytes, low byte first. */
const secondsBytes = (seconds: number): ReadonlyArray<number> => [
  seconds % 0x100,
  Math.floor(seconds / 0x100) % 0x100,
  Math.floor(seconds / 0x10000) % 0x100,
  Math.floor(seconds / 0x1000000),
]

/** Bytes for six exercises, `perExercise` each: `exercises`' own, then zeros. */
const exercisesBytes = (
  perExercise: number,
  exercises: ReadonlyArray<ReadonlyArray<number>>
): ReadonlyArray<number> =>
  Array.from({ length: 6 }, (_, exerciseIndex) => exercises[exerciseIndex] ?? []).flatMap(
    (bytes) => [...bytes, ...Array.from({ length: perExercise - bytes.length }, () => 0)]
  )

// The watch's bytes written out, so what a build already on a wrist sends is
// held to whatever the C writes now, which the watchapp's
// test/finished-workout-wire.test.ts holds to the decode.
describe('decodeWatchMessage', () => {
  /** Salk's 5 and 4 at Squat and 5 at Deadlift. */
  const afterVersion = [
    ...Session.bytesOfId('0123456789abcdef'),
    0,
    ...secondsBytes(STARTED_AT),
    ...secondsBytes(STARTED_AT + 2940),
    ...exercisesBytes(9, [
      [2, 5, 4],
      [1, 5],
    ]),
  ]
  const withoutSetTimes = [1, ...afterVersion]
  const withSetTimes = [
    2,
    ...afterVersion,
    ...exercisesBytes(24, [
      // 60 seconds after the start, having taken 40; 300 after, not known.
      [60, 0, 40, 0x2c, 0x01, 0],
      [0x7c, 0x0b, 255],
    ]),
  ]
  const salks = {
    sessionId: '0123456789abcdef',
    lifterIndex: 0,
    startedAt: STARTED_AT,
    endedAt: STARTED_AT + 2940,
    setRepsByExerciseIndex: [[5, 4], [5], [], [], [], []],
    warmUpTimesByExerciseIndex: [null, null, null, null, null, null],
    heartRate: null,
  }
  /** Version 2's bytes, then the heart rate: a sample every 5 seconds, `sampleCount` of them low byte first. */
  const withHeartRate = (
    samples: ReadonlyArray<number>,
    sampleCount = samples.length
  ): ReadonlyArray<number> => [
    3,
    ...withSetTimes.slice(1),
    5,
    sampleCount % 0x100,
    Math.floor(sampleCount / 0x100),
    ...samples,
  ]

  it('should read the message of a watch that sends no set times, each time null', () => {
    expect(withoutSetTimes).toHaveLength(72)
    expect(FinishedWorkout.decodeWatchMessage(withoutSetTimes)).toEqual({
      ...salks,
      setTimesByExerciseIndex: [[null, null], [null], [], [], [], []],
    })
  })

  it('should read when each set was entered and how long it took, or that it is not known', () => {
    expect(withSetTimes).toHaveLength(216)
    expect(FinishedWorkout.decodeWatchMessage(withSetTimes)).toEqual({
      ...salks,
      setTimesByExerciseIndex: [
        [
          { enteredAt: STARTED_AT + 60, tookSeconds: 40 },
          { enteredAt: STARTED_AT + 300, tookSeconds: null },
        ],
        [{ enteredAt: STARTED_AT + 2940, tookSeconds: 255 }],
        [],
        [],
        [],
        [],
      ],
    })
  })

  it('should read the heart rate after the times, and none where the watch read none', () => {
    const { setTimesByExerciseIndex } = FinishedWorkout.decodeWatchMessage(withSetTimes) ?? {}
    // More samples than the low byte of their count can say.
    const long = Array.from({ length: 300 }, () => 0x7f)

    expect(FinishedWorkout.decodeWatchMessage(withHeartRate([90, 0, 9]))).toEqual({
      ...salks,
      setTimesByExerciseIndex,
      heartRate: { everySeconds: 5, samplesHex: '5a0009' },
    })
    expect(FinishedWorkout.decodeWatchMessage(withHeartRate(long))?.heartRate).toEqual({
      everySeconds: 5,
      samplesHex: '7f'.repeat(300),
    })
    expect(
      [withHeartRate([]), withHeartRate([0, 0])].map(
        (message) => FinishedWorkout.decodeWatchMessage(message)?.heartRate
      )
    ).toEqual([null, null])
  })

  it('should read each warm-up before the heart rate, and none where it is not timed', () => {
    const withWarmUps = [
      4,
      ...withSetTimes.slice(1),
      // Deadlift's warm-up ended 2,900 seconds in, 0x0b54, having taken 600, 0x0258.
      ...exercisesBytes(4, [[], [0x54, 0x0b, 0x58, 0x02]]),
      5,
      2,
      0,
      90,
      91,
    ]
    const { setTimesByExerciseIndex } = FinishedWorkout.decodeWatchMessage(withSetTimes) ?? {}

    expect(withWarmUps).toHaveLength(216 + 24 + 3 + 2)
    expect(FinishedWorkout.decodeWatchMessage(withWarmUps)).toEqual({
      ...salks,
      setTimesByExerciseIndex,
      warmUpTimesByExerciseIndex: [
        null,
        { enteredAt: STARTED_AT + 2900, tookSeconds: 600 },
        null,
        null,
        null,
        null,
      ],
      heartRate: { everySeconds: 5, samplesHex: '5a5b' },
    })
    expect(FinishedWorkout.decodeWatchMessage(withWarmUps.slice(0, -1))).toBeNull()
  })

  it('should refuse a message with more or fewer heart rate samples than it says', () => {
    expect([
      FinishedWorkout.decodeWatchMessage(withHeartRate([90, 91], 1)),
      FinishedWorkout.decodeWatchMessage(withHeartRate([90, 91], 3)),
    ]).toEqual([null, null])
  })

  it("should refuse a version it doesn't know, and one under another's length", () => {
    expect([
      FinishedWorkout.decodeWatchMessage([0, ...afterVersion]),
      FinishedWorkout.decodeWatchMessage([2, ...afterVersion]),
      FinishedWorkout.decodeWatchMessage([1, ...withSetTimes.slice(1)]),
      FinishedWorkout.decodeWatchMessage([3, ...withSetTimes.slice(1)]),
      FinishedWorkout.decodeWatchMessage([4, ...withHeartRate([]).slice(1)]),
      FinishedWorkout.decodeWatchMessage([]),
    ]).toEqual([null, null, null, null, null, null])
  })
})

describe('receive', () => {
  it('should keep a workout whose session the phone sent, beside its own copy of the session', () => {
    const salks = decodedWorkout(MONDAY, 0)

    expect(FinishedWorkout.receive(keptAfterSending(MONDAY), salks)).toEqual({
      kind: 'Kept',
      kept: { sent: [MONDAY], waiting: [waitingOf(MONDAY, salks)], written: [] },
    })
  })

  it("should keep both lifters' workouts of one session", () => {
    const salks = decodedWorkout(MONDAY, 0)
    const curies = decodedWorkout(MONDAY, 1, [5, 5, 5, 5, 5])
    const afterSalks = FinishedWorkout.receive(keptAfterSending(MONDAY), salks)
    if (afterSalks.kind !== 'Kept') {
      throw new Error(`Not kept: ${afterSalks.kind}`)
    }

    expect(FinishedWorkout.receive(afterSalks.kept, curies)).toEqual({
      kind: 'Kept',
      kept: {
        sent: [MONDAY],
        waiting: [waitingOf(MONDAY, salks), waitingOf(MONDAY, curies)],
        written: [],
      },
    })
  })

  it('should keep a resend in place of the copy it has', () => {
    const first = decodedWorkout(MONDAY, 0, [5, 5, 5, 5, 4])
    const resent = decodedWorkout(MONDAY, 0, [5, 5, 5, 5, 3])
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY],
      waiting: [waitingOf(MONDAY, first)],
      written: [],
    }

    expect(FinishedWorkout.receive(kept, resent)).toEqual({
      kind: 'Kept',
      kept: { sent: [MONDAY], waiting: [waitingOf(MONDAY, resent)], written: [] },
    })
  })

  it("should find the session of a workout that arrives after the page saved another: the first's is still sent", () => {
    const salks = decodedWorkout(MONDAY, 0)

    expect(FinishedWorkout.receive(keptAfterSending(MONDAY, WEDNESDAY), salks)).toEqual({
      kind: 'Kept',
      kept: { sent: [MONDAY, WEDNESDAY], waiting: [waitingOf(MONDAY, salks)], written: [] },
    })
  })

  it('should forget the sessions sent before the one a workout comes back from, with what was written of them', () => {
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY, FRIDAY],
      waiting: [],
      written: [{ sessionId: MONDAY.id, lifterIndex: 0 }],
    }
    const salks = decodedWorkout(WEDNESDAY, 0)

    expect(FinishedWorkout.receive(kept, salks)).toEqual({
      kind: 'Kept',
      kept: { sent: [WEDNESDAY, FRIDAY], waiting: [waitingOf(WEDNESDAY, salks)], written: [] },
    })
  })

  it('should keep a workout still waiting when its session is forgotten, and take a resend of it', () => {
    const mondays = decodedWorkout(MONDAY, 0)
    const wednesdays = decodedWorkout(WEDNESDAY, 0)
    const afterMondays = FinishedWorkout.receive(keptAfterSending(MONDAY, WEDNESDAY), mondays)
    if (afterMondays.kind !== 'Kept') {
      throw new Error(`Not kept: ${afterMondays.kind}`)
    }
    const afterWednesdays = FinishedWorkout.receive(afterMondays.kept, wednesdays)
    if (afterWednesdays.kind !== 'Kept') {
      throw new Error(`Not kept: ${afterWednesdays.kind}`)
    }

    expect(afterWednesdays.kept).toEqual({
      sent: [WEDNESDAY],
      waiting: [waitingOf(MONDAY, mondays), waitingOf(WEDNESDAY, wednesdays)],
      written: [],
    })
    expect(FinishedWorkout.receive(afterWednesdays.kept, mondays)).toEqual({
      kind: 'Kept',
      kept: {
        sent: [WEDNESDAY],
        waiting: [waitingOf(WEDNESDAY, wednesdays), waitingOf(MONDAY, mondays)],
        written: [],
      },
    })
  })

  it('should answer a workout the page has already written without keeping it again', () => {
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY],
      waiting: [],
      written: [{ sessionId: MONDAY.id, lifterIndex: 0 }],
    }

    expect(FinishedWorkout.receive(kept, decodedWorkout(MONDAY, 0))).toEqual({
      kind: 'AlreadyWritten',
    })
  })

  it('should not answer a workout whose session the phone never sent', () => {
    expect(FinishedWorkout.receive(keptAfterSending(WEDNESDAY), decodedWorkout(MONDAY, 0))).toEqual(
      { kind: 'SessionNotSent' }
    )
    expect(
      FinishedWorkout.receive(FinishedWorkout.NOTHING_KEPT, decodedWorkout(MONDAY, 0))
    ).toEqual({ kind: 'SessionNotSent' })
  })

  it.each([
    ['of a lifter its session lacks', { ...decodedWorkout(MONDAY, 0), lifterIndex: 2 }],
    [
      'with more sets at an exercise than the lifter was asked for',
      decodedWorkout(MONDAY, 0, [5, 5, 5, 5, 5, 5]),
    ],
    [
      'with a set of more reps than any set can be',
      decodedWorkout(MONDAY, 0, [5, Session.MAX_REPS + 1]),
    ],
    [
      "with a set at an exercise the lifter's planned workout lacks",
      { ...decodedWorkout(MONDAY, 1), setRepsByExerciseIndex: [[5], [5], [], [], [], []] },
    ],
    [
      'with a set at an exercise the session lacks',
      { ...decodedWorkout(MONDAY, 0), setRepsByExerciseIndex: [[5], [5], [5], [], [], []] },
    ],
  ])(
    'should not answer or keep a workout %s: it is not of the session under its id',
    (_, finishedWorkout) => {
      expect(FinishedWorkout.receive(keptAfterSending(MONDAY), finishedWorkout)).toEqual({
        kind: 'NotOfItsSession',
      })
      // The workout as the session asks for it is kept.
      expect(
        FinishedWorkout.receive(keptAfterSending(MONDAY), decodedWorkout(MONDAY, 0)).kind
      ).toBe('Kept')
    }
  )
})

describe('a workout with sets of more reps than asked for', () => {
  it.each([[6], [Session.MAX_REPS]])('should be kept, and read back as it was: %i reps', (reps) => {
    const received = FinishedWorkout.receive(
      keptAfterSending(MONDAY),
      decodedWorkout(MONDAY, 0, [5, reps])
    )

    if (received.kind !== 'Kept') throw new Error(`Not kept: ${received.kind}`)
    const { waiting } = received.kept
    expect(waiting[0]?.finishedWorkout.setRepsByExerciseIndex[0]).toEqual([5, reps])
    expect(FinishedWorkout.decodeWaitingJson(FinishedWorkout.toWaitingJson(waiting))).toEqual({
      waiting,
      undecodable: [],
    })
  })
})

describe('the times of a waiting workout', () => {
  const waiting = waitingOf(MONDAY, decodedWorkout(MONDAY, 0, [5, 4]))
  const { setTimesByExerciseIndex, ...withoutTimes } = waiting.finishedWorkout

  /** `waiting` read back from JSON with `times` where its set times were. */
  const readBackWith = (times: object): FinishedWorkout.DecodedWaiting =>
    FinishedWorkout.decodeWaitingJson(
      JSON.stringify([{ session: MONDAY, finishedWorkout: { ...withoutTimes, ...times } }])
    )

  // What a build before set times kept in localStorage, and what its
  // PebbleKit JS hands the page.
  it('should each be null in a workout kept before set times were', () => {
    expect(readBackWith({})).toEqual({
      waiting: [
        {
          session: MONDAY,
          finishedWorkout: { ...withoutTimes, setTimesByExerciseIndex: [[null, null], [null]] },
        },
      ],
      undecodable: [],
    })
    expect(readBackWith({ setTimesByExerciseIndex })).toEqual({
      waiting: [waiting],
      undecodable: [],
    })
  })

  it('should leave beside them the reps under the field a page that knows no times reads', () => {
    expect(JSON.parse(FinishedWorkout.toWaitingJson([waiting]))).toMatchObject([
      { finishedWorkout: withoutTimes },
    ])
  })

  it('should never cost the workout its reps, whatever stands in their place', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (times) => {
        const readBack = readBackWith({ setTimesByExerciseIndex: times })

        expect(readBack.undecodable).toEqual([])
        expect(readBack.waiting).toMatchObject([{ finishedWorkout: withoutTimes }])
        expect(
          readBack.waiting[0]?.finishedWorkout.setTimesByExerciseIndex.map(({ length }) => length)
        ).toEqual([2, 1])
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it.each([
    ['a set too few', [setTimesByExerciseIndex[0]?.slice(0, 1)]],
    [
      'no time where one took no seconds',
      [[setTimesByExerciseIndex[0]?.[0], { enteredAt: STARTED_AT, tookSeconds: 0 }]],
    ],
  ])('should be read one by one, over %s', (_, times) => {
    expect(
      readBackWith({ setTimesByExerciseIndex: times }).waiting[0]?.finishedWorkout
        .setTimesByExerciseIndex
    ).toEqual([[setTimesByExerciseIndex[0]?.[0], null], [null]])
  })
})

describe('the warm-ups of a waiting workout', () => {
  const warmUpTimesByExerciseIndex = [{ enteredAt: STARTED_AT + 50, tookSeconds: 600 }, null]
  const waiting = waitingOf(MONDAY, {
    ...decodedWorkout(MONDAY, 0),
    warmUpTimesByExerciseIndex,
  })
  const { warmUpTimesByExerciseIndex: _warmUps, ...withoutWarmUps } = waiting.finishedWorkout

  /** `waiting` read back from JSON with `warmUps` where its warm-ups were. */
  const readBackWith = (warmUps: object): FinishedWorkout.DecodedWaiting =>
    FinishedWorkout.decodeWaitingJson(
      JSON.stringify([{ session: MONDAY, finishedWorkout: { ...withoutWarmUps, ...warmUps } }])
    )

  it('should be read back as kept, and each be null in a workout kept before warm-ups were', () => {
    expect(readBackWith({ warmUpTimesByExerciseIndex })).toEqual({
      waiting: [waiting],
      undecodable: [],
    })
    expect(readBackWith({}).waiting[0]?.finishedWorkout.warmUpTimesByExerciseIndex).toEqual([
      null,
      null,
    ])
  })

  it('should never cost the workout its reps, whatever stands in their place', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (warmUps) => {
        const readBack = readBackWith({ warmUpTimesByExerciseIndex: warmUps })

        expect(readBack.undecodable).toEqual([])
        expect(readBack.waiting).toMatchObject([{ finishedWorkout: withoutWarmUps }])
        expect(readBack.waiting[0]?.finishedWorkout.warmUpTimesByExerciseIndex).toHaveLength(2)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should be read one by one, a warm-up of no seconds as none', () => {
    expect(
      readBackWith({
        warmUpTimesByExerciseIndex: [
          warmUpTimesByExerciseIndex[0],
          { enteredAt: STARTED_AT, tookSeconds: 0 },
        ],
      }).waiting[0]?.finishedWorkout.warmUpTimesByExerciseIndex
    ).toEqual(warmUpTimesByExerciseIndex)
  })
})

describe('the heart rate of a waiting workout', () => {
  const waiting = waitingOf(MONDAY, decodedWorkout(MONDAY, 0))
  const { heartRate: _heartRate, ...withoutHeartRate } = waiting.finishedWorkout

  /** `waiting` read back from JSON with `fields` where its heart rate was. */
  const readBackWith = (fields: object): FinishedWorkout.DecodedWaiting =>
    FinishedWorkout.decodeWaitingJson(
      JSON.stringify([{ session: MONDAY, finishedWorkout: { ...withoutHeartRate, ...fields } }])
    )

  it('should be null in a workout kept before the watch sent one', () => {
    expect(readBackWith({})).toEqual({
      waiting: [
        { session: MONDAY, finishedWorkout: { ...waiting.finishedWorkout, heartRate: null } },
      ],
      undecodable: [],
    })
  })

  it.each([
    ['text', '5a5f'],
    ['half a sample', { everySeconds: 5, samplesHex: '5a5' }],
    ['no sample', { everySeconds: 5, samplesHex: '' }],
    ['no time between samples', { everySeconds: 0, samplesHex: '5a' }],
  ])('should be null, and never cost the workout its reps, where there is %s', (_, heartRate) => {
    const { waiting: readBack, undecodable } = readBackWith({ heartRate })

    expect(undecodable).toEqual([])
    expect(readBack[0]?.finishedWorkout).toEqual({ ...waiting.finishedWorkout, heartRate: null })
  })

  it('should give its samples in beats per minute, null where there was no reading', () => {
    expect(FinishedWorkout.heartRateSamplesOf({ everySeconds: 5, samplesHex: '5a5f0068' })).toEqual(
      [90, 95, null, 104]
    )
  })
})

describe('decodeWaitingJson', () => {
  it('should name what is no list, and never throw', () => {
    for (const json of ['', '{', '{}', 'null', '3']) {
      expect(FinishedWorkout.decodeWaitingJson(json)).toEqual({
        waiting: [],
        undecodable: ['waiting'],
      })
    }
  })

  it('should leave out only the workouts it cannot read', () => {
    expect(FinishedWorkout.decodeWaitingJson('[{"session":null}, 3]')).toEqual({
      waiting: [],
      undecodable: ['waiting[0]', 'waiting[1]'],
    })
  })
})

describe('markWritten', () => {
  it('should move a waiting workout to written while its session is sent', () => {
    const salks = decodedWorkout(MONDAY, 0)
    const curies = decodedWorkout(MONDAY, 1)
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY],
      waiting: [waitingOf(MONDAY, salks), waitingOf(MONDAY, curies)],
      written: [],
    }

    expect(FinishedWorkout.markWritten(kept, salks)).toEqual({
      sent: [MONDAY],
      waiting: [waitingOf(MONDAY, curies)],
      written: [{ sessionId: MONDAY.id, lifterIndex: 0 }],
    })
  })

  it('should only forget a waiting workout whose session is no longer sent', () => {
    const mondays = decodedWorkout(MONDAY, 0)
    const kept: FinishedWorkout.PhoneKept = {
      sent: [WEDNESDAY],
      waiting: [waitingOf(MONDAY, mondays)],
      written: [],
    }

    expect(FinishedWorkout.markWritten(kept, mondays)).toEqual({
      sent: [WEDNESDAY],
      waiting: [],
      written: [],
    })
  })

  it('should make a late resend of the workout already written', () => {
    const salks = decodedWorkout(MONDAY, 0)
    const received = FinishedWorkout.receive(keptAfterSending(MONDAY), salks)
    if (received.kind !== 'Kept') {
      throw new Error(`Not kept: ${received.kind}`)
    }

    const afterWriting = FinishedWorkout.markWritten(received.kept, salks)

    expect(FinishedWorkout.receive(afterWriting, salks)).toEqual({ kind: 'AlreadyWritten' })
  })
})

describe('holdsWorkoutOfSession', () => {
  it('should hold a workout of a session once one is waiting or written, and of no other', () => {
    const salks = decodedWorkout(MONDAY, 0)
    const waiting: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY],
      waiting: [waitingOf(MONDAY, salks)],
      written: [],
    }
    const written = FinishedWorkout.markWritten(waiting, salks)

    expect([
      FinishedWorkout.holdsWorkoutOfSession(keptAfterSending(MONDAY), MONDAY.id),
      FinishedWorkout.holdsWorkoutOfSession(waiting, MONDAY.id),
      FinishedWorkout.holdsWorkoutOfSession(written, MONDAY.id),
      FinishedWorkout.holdsWorkoutOfSession(waiting, WEDNESDAY.id),
    ]).toEqual([false, true, true, false])
  })
})

describe('sessionToSend', () => {
  it('should be none before the page has saved or sent a session', () => {
    expect(FinishedWorkout.sessionToSend(FinishedWorkout.NOTHING_KEPT)).toBeNull()
  })

  it('should be the last session sent while no finished workout of it has come back', () => {
    const mondays = decodedWorkout(MONDAY, 0)
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY],
      waiting: [waitingOf(MONDAY, mondays)],
      written: [],
    }

    expect(FinishedWorkout.sessionToSend(kept)).toBe(WEDNESDAY)
  })

  it('should be none once a finished workout of the last session waits or is written: the watch has finished it', () => {
    const wednesdays = decodedWorkout(WEDNESDAY, 1)
    const waiting: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY],
      waiting: [waitingOf(WEDNESDAY, wednesdays)],
      written: [],
    }

    expect([
      FinishedWorkout.sessionToSend(waiting),
      FinishedWorkout.sessionToSend(FinishedWorkout.markWritten(waiting, wednesdays)),
    ]).toEqual([null, null])
  })
})

describe('toReceivedMessage', () => {
  it("should write the session's id as its bytes, then the lifter's index", () => {
    expect(
      FinishedWorkout.toReceivedMessage({ sessionId: '0123456789abcdef', lifterIndex: 1 })
    ).toEqual({ FinishedWorkoutReceived: [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 1] })
  })
})

/** `value` as JSON gives it back from `localStorage`. */
const throughJson = (value: unknown): object => {
  const parsed: unknown = JSON.parse(JSON.stringify(value))
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Not a JSON object')
  }
  return parsed
}

describe('decodeKept', () => {
  it('should read back whatever was kept, sessions of records with their Patient and ExerciseRequest ids', () => {
    fc.assert(
      fc.property(phoneKeptArbitrary, (kept) => {
        expect(FinishedWorkout.decodeKept(throughJson(kept))).toStrictEqual({
          kept,
          undecodable: [],
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  const mondaysWaiting = waitingOf(MONDAY, decodedWorkout(MONDAY, 0))

  it.each([
    [
      'a list missing',
      { sent: [MONDAY], waiting: [mondaysWaiting] },
      { sent: [MONDAY], waiting: [mondaysWaiting], written: [] },
      ['written'],
    ],
    [
      'a sent session that is no session',
      { sent: [{ id: 'monday' }, MONDAY], waiting: [mondaysWaiting], written: [] },
      { sent: [MONDAY], waiting: [mondaysWaiting], written: [] },
      ['sent[0]'],
    ],
    [
      'a waiting workout with no session',
      {
        sent: [MONDAY],
        waiting: [{ finishedWorkout: mondaysWaiting.finishedWorkout }, mondaysWaiting],
        written: [],
      },
      { sent: [MONDAY], waiting: [mondaysWaiting], written: [] },
      ['waiting[0]'],
    ],
    [
      'a waiting workout with reps that are no numbers',
      {
        sent: [MONDAY],
        waiting: [
          mondaysWaiting,
          {
            session: MONDAY,
            finishedWorkout: { ...mondaysWaiting.finishedWorkout, setRepsByExerciseIndex: [['5']] },
          },
        ],
        written: [],
      },
      { sent: [MONDAY], waiting: [mondaysWaiting], written: [] },
      ['waiting[1]'],
    ],
    [
      'a waiting workout that is not of its own session',
      {
        sent: [MONDAY],
        waiting: [
          { session: WEDNESDAY, finishedWorkout: mondaysWaiting.finishedWorkout },
          {
            session: MONDAY,
            finishedWorkout: { ...mondaysWaiting.finishedWorkout, setRepsByExerciseIndex: [[100]] },
          },
          mondaysWaiting,
        ],
        written: [],
      },
      { sent: [MONDAY], waiting: [mondaysWaiting], written: [] },
      ['waiting[0]', 'waiting[1]'],
    ],
    [
      'a written id with no lifter',
      {
        sent: [MONDAY],
        waiting: [],
        written: [{ sessionId: MONDAY.id }, { sessionId: MONDAY.id, lifterIndex: 1 }],
      },
      { sent: [MONDAY], waiting: [], written: [{ sessionId: MONDAY.id, lifterIndex: 1 }] },
      ['written[0]'],
    ],
  ])(
    'should leave out %s, name it, and keep everything beside it',
    (_, fields, kept, undecodable) => {
      expect(FinishedWorkout.decodeKept(throughJson(fields))).toStrictEqual({ kept, undecodable })
    }
  )
})
