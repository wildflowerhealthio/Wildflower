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
  lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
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

/** A lifter's workout of `session` as the watch's message decodes: a list of reps for each exercise the wire carries. */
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
})

/** `decoded` as the phone keeps it: a list of reps for each exercise of its session. */
const keptWorkout = (decoded: FinishedWorkout.Type): FinishedWorkout.Type => ({
  ...decoded,
  setRepsByExerciseIndex: decoded.setRepsByExerciseIndex.slice(0, 2),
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

describe('receive', () => {
  it('should keep a workout whose session the phone sent, beside its own copy of the session', () => {
    const ruths = decodedWorkout(MONDAY, 0)

    expect(FinishedWorkout.receive(keptAfterSending(MONDAY), ruths)).toEqual({
      kind: 'Kept',
      kept: { sent: [MONDAY], waiting: [waitingOf(MONDAY, ruths)], written: [] },
    })
  })

  it("should keep both lifters' workouts of one session", () => {
    const ruths = decodedWorkout(MONDAY, 0)
    const chloes = decodedWorkout(MONDAY, 1, [5, 5, 5, 5, 5])
    const afterRuths = FinishedWorkout.receive(keptAfterSending(MONDAY), ruths)
    if (afterRuths.kind !== 'Kept') {
      throw new Error(`Not kept: ${afterRuths.kind}`)
    }

    expect(FinishedWorkout.receive(afterRuths.kept, chloes)).toEqual({
      kind: 'Kept',
      kept: {
        sent: [MONDAY],
        waiting: [waitingOf(MONDAY, ruths), waitingOf(MONDAY, chloes)],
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
    const ruths = decodedWorkout(MONDAY, 0)

    expect(FinishedWorkout.receive(keptAfterSending(MONDAY, WEDNESDAY), ruths)).toEqual({
      kind: 'Kept',
      kept: { sent: [MONDAY, WEDNESDAY], waiting: [waitingOf(MONDAY, ruths)], written: [] },
    })
  })

  it('should forget the sessions sent before the one a workout comes back from, with what was written of them', () => {
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY, FRIDAY],
      waiting: [],
      written: [{ sessionId: MONDAY.id, lifterIndex: 0 }],
    }
    const ruths = decodedWorkout(WEDNESDAY, 0)

    expect(FinishedWorkout.receive(kept, ruths)).toEqual({
      kind: 'Kept',
      kept: { sent: [WEDNESDAY, FRIDAY], waiting: [waitingOf(WEDNESDAY, ruths)], written: [] },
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
    const ruths = decodedWorkout(MONDAY, 0)
    const chloes = decodedWorkout(MONDAY, 1)
    const kept: FinishedWorkout.PhoneKept = {
      sent: [MONDAY],
      waiting: [waitingOf(MONDAY, ruths), waitingOf(MONDAY, chloes)],
      written: [],
    }

    expect(FinishedWorkout.markWritten(kept, ruths)).toEqual({
      sent: [MONDAY],
      waiting: [waitingOf(MONDAY, chloes)],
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
    const ruths = decodedWorkout(MONDAY, 0)
    const received = FinishedWorkout.receive(keptAfterSending(MONDAY), ruths)
    if (received.kind !== 'Kept') {
      throw new Error(`Not kept: ${received.kind}`)
    }

    const afterWriting = FinishedWorkout.markWritten(received.kept, ruths)

    expect(FinishedWorkout.receive(afterWriting, ruths)).toEqual({ kind: 'AlreadyWritten' })
  })
})

describe('holdsWorkoutOfSession', () => {
  it('should hold a workout of a session once one is waiting or written, and of no other', () => {
    const ruths = decodedWorkout(MONDAY, 0)
    const waiting: FinishedWorkout.PhoneKept = {
      sent: [MONDAY, WEDNESDAY],
      waiting: [waitingOf(MONDAY, ruths)],
      written: [],
    }
    const written = FinishedWorkout.markWritten(waiting, ruths)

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
