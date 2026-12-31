import { makeMessageKeyRecorder, type MessageKeyRecorder } from '@wildflowerhealthio/pebble-pkjs'
import {
  FinishedWorkout,
  PhoneSettings,
  Session,
} from '@wildflowerhealthio/watch-lifts-core-js/pkjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import manifest from '../package.json' with { type: 'json' }

// src/index.ts is the glue between PebbleKit JS and the core: what the page's
// response means, the session it makes and the bytes the watch receives are
// PhoneSettings' and Session's, tested in the core. These run the glue itself,
// loaded fresh per test over stand-ins for the PebbleKit JS globals
// (pebble-pkjs/pebble-kit-js): the page opened pre-filled, a save stored and
// its session sent, a session made from the lifters' records kept whole and
// sent, the session sent again, a stored record from another build, and a
// finished workout from the watch kept and answered. Every message passes
// through a MessageKeyRecorder, so a test also fails when a key the phone reads
// or writes isn't in the Pebble manifest.

/** src/index.ts, imported by URL so the Node-side type-check never loads its ES5 globals. */
const INDEX_URL = new URL('src/index.ts', import.meta.url).href

const STORAGE_KEY = 'settings'
const UNDECODABLE_STORAGE_KEY = 'settings-undecodable'

const SAVED: PhoneSettings.Saved = {
  lifterNames: ['Salk', 'Curie'],
  weights: [
    [135, 95, 85, 65, 185],
    [115, 75, 70, 55, 155],
  ],
  sessionId: '0123456789abcdef',
}

let listeners: Record<string, (event?: unknown) => void>
let sent: Array<unknown>
/** The message keys the glue and the core used. */
let messageKeys: MessageKeyRecorder
let opened: Array<string>
let storage: Map<string, string>
let sendSucceeds: boolean
/** Whether localStorage refuses every write, as a full one does. */
let storageIsFull: boolean
/** What localStorage held as each message was sent. */
let storedWhenSent: Array<string | undefined>

beforeEach(async () => {
  listeners = {}
  sent = []
  messageKeys = makeMessageKeyRecorder(manifest.pebble.messageKeys)
  opened = []
  storage = new Map()
  sendSucceeds = true
  storageIsFull = false
  storedWhenSent = []
  vi.stubGlobal('Pebble', {
    addEventListener: (type: string, listener: (event?: unknown) => void) => {
      listeners[type] = listener
    },
    openURL: (url: string) => {
      opened.push(url)
    },
    sendAppMessage: (message: object, onSuccess: () => void, onFailure: (e: unknown) => void) => {
      messageKeys.recordWrites(message)
      if (sendSucceeds) {
        sent.push(message)
        storedWhenSent.push(storage.get(STORAGE_KEY))
        onSuccess()
      } else {
        onFailure({ error: 'not running' })
      }
    },
  })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storageIsFull) {
        throw new Error('QuotaExceededError')
      }
      storage.set(key, value)
    },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules()
  await import(/* @vite-ignore */ INDEX_URL)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  expect(messageKeys.unlistedKeys()).toEqual([])
})

/** A session a signed-in page sends: Salk alone, from his record. */
const SESSION_OF_RECORDS: Session.OfRecords = {
  id: 'fedcba9876543210',
  unit: 'kg',
  barWeight: 20,
  lifters: [{ name: 'Salk', patientId: 'patient-salk' }],
  exercises: [
    {
      exerciseId: 'squat',
      name: 'Squat',
      planned: [{ load: 42.5, sets: 5, reps: 5, exerciseRequestId: 'request-squat' }],
    },
  ],
}

/** A signed-in page sends `session`, as the phone app hands its response over. */
const sendFromRecords = (session: Session.OfRecords): void => {
  listeners['webviewclosed']?.({
    response: encodeURIComponent(PhoneSettings.toSessionResponse(session, [])),
  })
}

/** The page saves `saved`, as the phone app hands its response over. */
const save = (saved: PhoneSettings.Saved): void => {
  listeners['webviewclosed']?.({ response: encodeURIComponent(JSON.stringify(saved)) })
}

const pageUrl = (
  settings: PhoneSettings.Settings,
  waiting: ReadonlyArray<FinishedWorkout.Waiting> = []
): string =>
  PhoneSettings.configurationUrl('https://watch-lifts.wildflowerhealth.io/', settings, waiting)

/** The message carrying the session `saved` makes. */
const sessionMessage = (saved: PhoneSettings.Saved): Session.WatchMessage => {
  const session = PhoneSettings.toSession(saved, saved.sessionId)
  if ('kind' in session) {
    throw new Error(`Not a session: ${session.kind}`)
  }
  return Session.toWatchMessage(session)
}

describe('the settings page', () => {
  it('should open with the default names and weights before any were saved', () => {
    listeners['showConfiguration']?.()
    expect(opened).toEqual([pageUrl(PhoneSettings.DEFAULT)])
  })

  it('should open with the names and weights last saved', () => {
    // Arrange
    save(SAVED)

    // Act
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(SAVED)])
  })

  // What the build before lifters had names kept on the phone.
  it('should open with weights stored alone, under the default names', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify({ weights: SAVED.weights }))

    // Act
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([
      pageUrl({ lifterNames: PhoneSettings.DEFAULT.lifterNames, weights: SAVED.weights }),
    ])
  })

  it.each([
    ['text that is not JSON', '{"weights":'],
    ['weights of another shape', JSON.stringify({ weights: [[1, 2, 3]] })],
  ])('should still open, with the defaults, over a stored record of %s', (_, stored) => {
    // Arrange
    storage.set(STORAGE_KEY, stored)

    // Act
    listeners['showConfiguration']?.()

    // Assert: opened, and the record no longer in the way.
    expect(opened).toEqual([pageUrl(PhoneSettings.DEFAULT)])
    expect(storage.get(STORAGE_KEY)).toBe(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))
  })
})

describe('a save', () => {
  it('should send the watch the session the settings make', () => {
    save(SAVED)
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it('should change nothing when the page closed without saving', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    listeners['webviewclosed']?.({ response: '' })
    listeners['webviewclosed']?.({ response: undefined })
    listeners['showConfiguration']?.()

    // Assert
    expect(sent).toEqual([])
    expect(opened).toEqual([pageUrl(SAVED)])
  })
})

describe('workouts waiting on the phone', () => {
  const waiting: ReadonlyArray<FinishedWorkout.Waiting> = [
    {
      session: SESSION_OF_RECORDS,
      finishedWorkout: {
        sessionId: SESSION_OF_RECORDS.id,
        lifterIndex: 0,
        startedAt: 1_800_000_000,
        endedAt: 1_800_002_940,
        setRepsByExerciseIndex: [[5, 5, 5, 5, 5]],
        setTimesByExerciseIndex: [Array.from({ length: 5 }, () => null)],
        warmUpTimesByExerciseIndex: [null],
        heartRate: null,
      },
    },
  ]

  it('should be handed to the page, and forgotten only once it says they are written', () => {
    // Arrange
    const kept: PhoneSettings.Kept = {
      ...PhoneSettings.DEFAULT,
      sent: [SESSION_OF_RECORDS],
      waiting,
      written: [],
    }
    storage.set(STORAGE_KEY, PhoneSettings.toStored(kept))
    const urlWithWaiting = pageUrl(PhoneSettings.DEFAULT, waiting)

    // Act: closed without a hand-back, then opened again and handed back.
    listeners['showConfiguration']?.()
    listeners['webviewclosed']?.({ response: '' })
    listeners['showConfiguration']?.()
    listeners['webviewclosed']?.({
      response: encodeURIComponent(
        PhoneSettings.toWrittenResponse(waiting.map(({ finishedWorkout }) => finishedWorkout))
      ),
    })
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([urlWithWaiting, urlWithWaiting, pageUrl(PhoneSettings.DEFAULT)])
    expect(sent).toEqual([])
  })
})

describe("a session sent from the lifters' records", () => {
  it('should reach the watch as the session it is, and stay on the phone with its ids', () => {
    // Act
    sendFromRecords(SESSION_OF_RECORDS)

    // Assert: the watch's bytes are those of the session without its ids.
    const withoutIds: Session.Type = {
      id: SESSION_OF_RECORDS.id,
      unit: 'kg',
      barWeight: 20,
      lifters: [{ name: 'Salk' }],
      exercises: [
        { exerciseId: 'squat', name: 'Squat', planned: [{ load: 42.5, sets: 5, reps: 5 }] },
      ],
    }
    expect(sent).toEqual([Session.toWatchMessage(withoutIds)])
    expect(JSON.stringify(sent)).not.toContain('patient-salk')
    expect(
      PhoneSettings.decodeStored(storage.get(STORAGE_KEY) ?? '').kept.sent.at(-1)
    ).toStrictEqual(SESSION_OF_RECORDS)
  })

  it('should be the one sent when the watchapp starts, in place of the one the settings made', () => {
    // Arrange
    save(SAVED)
    sendFromRecords(SESSION_OF_RECORDS)
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([Session.toWatchMessage(SESSION_OF_RECORDS)])
  })

  it('should leave the names and weights the page opens with as they were', () => {
    // Arrange
    save(SAVED)

    // Act
    sendFromRecords(SESSION_OF_RECORDS)
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(SAVED)])
  })

  it('should give way to the session of a later save of the table', () => {
    // Arrange
    sendFromRecords(SESSION_OF_RECORDS)
    sent = []

    // Act
    save(SAVED)
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED), sessionMessage(SAVED)])
  })
})

describe('the watchapp starting', () => {
  it('should send the session last saved again, byte for byte', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it('should send nothing before the page has saved', () => {
    listeners['ready']?.()
    expect(sent).toEqual([])
  })

  it('should send nothing for weights stored alone: no session was ever made of them', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify({ weights: SAVED.weights }))

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([])
  })

  // What the build before sessions were kept whole stored.
  it('should send the session of settings stored with its id alone', () => {
    // Arrange
    storage.set(STORAGE_KEY, JSON.stringify(SAVED))

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })

  it("should send nothing, and not throw, over a stored record that doesn't decode", () => {
    // Arrange
    storage.set(STORAGE_KEY, 'not the settings')

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([])
    expect(storage.get(STORAGE_KEY)).toBe(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))
  })

  // The settings page can save while the watchapp isn't running.
  it('should reach the watch at its next start after a send that failed', () => {
    // Arrange
    sendSucceeds = false
    save(SAVED)
    sendSucceeds = true

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(SAVED)])
  })
})

/** The session `saved` makes. */
const sessionOf = (saved: PhoneSettings.Saved): Session.Type => {
  const session = PhoneSettings.toSession(saved, saved.sessionId)
  if ('kind' in session) {
    throw new Error(`Not a session: ${session.kind}`)
  }
  return session
}

const STARTED_AT = 1_800_000_000
const ENDED_AT = STARTED_AT + 2940

const lowByteFirst = (seconds: number): ReadonlyArray<number> => [
  seconds % 0x100,
  Math.floor(seconds / 0x100) % 0x100,
  Math.floor(seconds / 0x10000) % 0x100,
  Math.floor(seconds / 0x1000000),
]

/**
 * The watch's FinishedWorkout bytes, of the version with no set times, for a
 * lifter who entered `squatReps` at the first exercise and nothing after.
 */
const finishedWorkoutBytes = (
  sessionId: string,
  lifterIndex: number,
  squatReps: ReadonlyArray<number>
): ReadonlyArray<number> => {
  const untilSecondExercise = [
    1,
    ...Session.bytesOfId(sessionId),
    lifterIndex,
    ...lowByteFirst(STARTED_AT),
    ...lowByteFirst(ENDED_AT),
    squatReps.length,
    ...squatReps,
  ]
  const zerosAfter = Array.from(
    { length: (FinishedWorkout.WIRE_BYTES_BY_VERSION[1] ?? 0) - untilSecondExercise.length },
    () => 0
  )
  return [...untilSecondExercise, ...zerosAfter]
}

/** The phone app hands over `payload`, a message from the watch. */
const receive = (payload: unknown): void => {
  listeners['appmessage']?.({ payload: messageKeys.recordReads(payload) })
}

/** The watch sends `bytes` under the FinishedWorkout key. */
const receiveFromWatch = (bytes: ReadonlyArray<number>): void => {
  receive({ FinishedWorkout: bytes })
}

/** The sessions sent and the finished workouts the phone keeps, beside its settings. */
const workoutsKept = (): FinishedWorkout.PhoneKept => {
  const { kept } = PhoneSettings.decodeStored(storage.get(STORAGE_KEY) ?? '')
  return { sent: kept.sent, waiting: kept.waiting, written: kept.written }
}

/** A lifter's workout of the session `saved` makes, as the phone keeps it. */
const waitingOf = (
  saved: PhoneSettings.Saved,
  lifterIndex: number,
  squatReps: ReadonlyArray<number>
): FinishedWorkout.Waiting => ({
  session: sessionOf(saved),
  finishedWorkout: {
    sessionId: saved.sessionId,
    lifterIndex,
    startedAt: STARTED_AT,
    endedAt: ENDED_AT,
    setRepsByExerciseIndex: [squatReps, [], [], [], []],
    setTimesByExerciseIndex: [squatReps.map(() => null), [], [], [], []],
    warmUpTimesByExerciseIndex: [null, null, null, null, null],
    heartRate: null,
  },
})

const received = (sessionId: string, lifterIndex: number): FinishedWorkout.ReceivedMessage =>
  FinishedWorkout.toReceivedMessage({ sessionId, lifterIndex })

const LATER_SAVED: PhoneSettings.Saved = { ...SAVED, sessionId: 'fedcba9876543210' }

describe('a session sent', () => {
  it('should be kept by its id, every one the page saves', () => {
    save(SAVED)
    save(LATER_SAVED)

    expect(workoutsKept()).toEqual({
      sent: [sessionOf(SAVED), sessionOf(LATER_SAVED)],
      waiting: [],
      written: [],
    })
  })

  // What the build before every session sent was kept stored: the settings
  // and the one session last sent, whole.
  it('should be found by a finished workout when it was stored as the one session last sent', () => {
    // Arrange
    storage.set(
      STORAGE_KEY,
      JSON.stringify({ ...PhoneSettings.DEFAULT, session: SESSION_OF_RECORDS })
    )

    // Act
    listeners['ready']?.()
    receiveFromWatch(finishedWorkoutBytes(SESSION_OF_RECORDS.id, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([
      Session.toWatchMessage(SESSION_OF_RECORDS),
      received(SESSION_OF_RECORDS.id, 0),
    ])
    expect(workoutsKept()).toEqual({
      sent: [SESSION_OF_RECORDS],
      waiting: [
        {
          session: SESSION_OF_RECORDS,
          finishedWorkout: {
            sessionId: SESSION_OF_RECORDS.id,
            lifterIndex: 0,
            startedAt: STARTED_AT,
            endedAt: ENDED_AT,
            setRepsByExerciseIndex: [[5, 5, 5, 5, 4]],
            setTimesByExerciseIndex: [[null, null, null, null, null]],
            warmUpTimesByExerciseIndex: [null],
            heartRate: null,
          },
        },
      ],
      written: [],
    })
  })
})

describe('a finished workout from the watch', () => {
  it('should be kept beside its session, and answered once it is stored', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0)])
    expect(workoutsKept()).toEqual({
      sent: [sessionOf(SAVED)],
      waiting: [waitingOf(SAVED, 0, [5, 5, 5, 5, 4])],
      written: [],
    })
    expect(storedWhenSent.at(-1)).toBe(storage.get(STORAGE_KEY))
  })

  it("should keep both lifters' workouts, each answered", () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 1, [5, 5, 5, 5, 5]))

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0), received(SAVED.sessionId, 1)])
    expect(workoutsKept().waiting).toEqual([
      waitingOf(SAVED, 0, [5, 5, 5, 5, 4]),
      waitingOf(SAVED, 1, [5, 5, 5, 5, 5]),
    ])
  })

  // The SDK emulator's phone side: the bytes under the key's number, and the
  // name there with nothing that decodes under it.
  it("should be read from under the key's number when the name holds nothing", () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    receive({
      '10001': finishedWorkoutBytes(SAVED.sessionId, 1, [5, 5, 5, 5, 5]),
      FinishedWorkout: undefined,
    })

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 1)])
    expect(workoutsKept().waiting).toEqual([waitingOf(SAVED, 1, [5, 5, 5, 5, 5])])
  })

  it("should read the workout under the key's name before any other value", () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act: two workouts in one dictionary, which the watch never sends.
    receive({
      '10001': finishedWorkoutBytes(SAVED.sessionId, 1, [5, 5, 5, 5, 5]),
      FinishedWorkout: finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]),
    })

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0)])
    expect(workoutsKept().waiting).toEqual([waitingOf(SAVED, 0, [5, 5, 5, 5, 4])])
  })

  it('should answer a resend again and keep one copy', () => {
    // Arrange
    save(SAVED)
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0)])
    expect(workoutsKept().waiting).toEqual([waitingOf(SAVED, 0, [5, 5, 5, 5, 4])])
  })

  it('should find its session after the page has saved another', () => {
    // Arrange
    save(SAVED)
    save(LATER_SAVED)
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0)])
    expect(workoutsKept()).toEqual({
      sent: [sessionOf(SAVED), sessionOf(LATER_SAVED)],
      waiting: [waitingOf(SAVED, 0, [5, 5, 5, 5, 4])],
      written: [],
    })
  })

  it('should answer one the page has already written, keeping nothing again', () => {
    // Arrange
    save(SAVED)
    const written: FinishedWorkout.PhoneKept = {
      sent: [sessionOf(SAVED)],
      waiting: [],
      written: [{ sessionId: SAVED.sessionId, lifterIndex: 0 }],
    }
    storage.set(
      STORAGE_KEY,
      PhoneSettings.toStored(PhoneSettings.withWorkouts(PhoneSettings.NOTHING_SAVED, written))
    )
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([received(SAVED.sessionId, 0)])
    expect(workoutsKept()).toEqual(written)
  })

  it('should not answer one whose session the phone never sent, and keep nothing', () => {
    // Arrange
    save(SAVED)
    sent = []
    const storedBefore = storage.get(STORAGE_KEY)

    // Act
    receiveFromWatch(finishedWorkoutBytes(LATER_SAVED.sessionId, 0, [5, 5, 5, 5, 4]))

    // Assert
    expect(sent).toEqual([])
    expect(storage.get(STORAGE_KEY)).toBe(storedBefore)
  })

  it.each([
    [
      'bytes cut short',
      { FinishedWorkout: finishedWorkoutBytes(SAVED.sessionId, 0, [5]).slice(1) },
    ],
    ['no FinishedWorkout key', { Session: [1, 2, 3] }],
    ['no dictionary', undefined],
  ])('should not answer, or throw, for a message with %s', (_, payload) => {
    // Arrange
    save(SAVED)
    sent = []

    // Act
    receive(payload)

    // Assert
    expect(sent).toEqual([])
    expect(workoutsKept().waiting).toEqual([])
  })

  it('should stop the session being sent at the next start: the watch has finished it', () => {
    // Arrange
    save(SAVED)
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([])
  })

  it('should leave a session saved since to be sent at the next start', () => {
    // Arrange
    save(SAVED)
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    save(LATER_SAVED)
    sent = []

    // Act
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([sessionMessage(LATER_SAVED)])
  })

  it("should keep a workout of a session made from the lifters' records with that session's Patient and ExerciseRequest ids, and stop the session being sent", () => {
    // Arrange
    sendFromRecords(SESSION_OF_RECORDS)
    sent = []

    // Act
    receiveFromWatch(finishedWorkoutBytes(SESSION_OF_RECORDS.id, 0, [5, 5, 5, 5, 5]))
    listeners['ready']?.()

    // Assert
    expect(sent).toEqual([received(SESSION_OF_RECORDS.id, 0)])
    expect(workoutsKept().waiting.map(({ session }) => session)).toStrictEqual([SESSION_OF_RECORDS])
  })

  it('should leave the settings as they were, and be handed to the page beside them', () => {
    // Arrange
    save(SAVED)

    // Act
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(SAVED, [waitingOf(SAVED, 0, [5, 5, 5, 5, 4])])])
  })

  it('should not answer when localStorage refuses the write: the workout stays waiting on the watch', () => {
    // Arrange
    save(SAVED)
    sent = []
    storageIsFull = true

    // Act
    expect(() => {
      receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 4]))
    }).toThrow()

    // Assert
    expect(sent).toEqual([])
    expect(workoutsKept().waiting).toEqual([])
  })

  it('should not answer or keep a workout that is not of the session under its id', () => {
    // Arrange
    save(SAVED)
    sent = []

    // Act: six sets where the session asks for five.
    receiveFromWatch(finishedWorkoutBytes(SAVED.sessionId, 0, [5, 5, 5, 5, 5, 5]))

    // Assert
    expect(sent).toEqual([])
    expect(workoutsKept().waiting).toEqual([])
  })
})

describe('a stored record part of which does not decode', () => {
  it('should keep the finished workouts that decode, and put the record as it was aside before rewriting it', () => {
    // Arrange: a waiting workout beside settings and a sent session this build can't read.
    const waiting = waitingOf(SAVED, 0, [5, 5, 5, 5, 4])
    const stored = JSON.stringify({
      lifterNames: ['', 'Curie'],
      weights: SAVED.weights,
      sent: [{ id: 'not a session' }, sessionOf(SAVED)],
      waiting: [waiting],
      written: [],
    })
    storage.set(STORAGE_KEY, stored)

    // Act
    listeners['showConfiguration']?.()

    // Assert
    expect(opened).toEqual([pageUrl(PhoneSettings.DEFAULT, [waiting])])
    expect(storage.get(UNDECODABLE_STORAGE_KEY)).toBe(stored)
    expect(workoutsKept()).toEqual({ sent: [sessionOf(SAVED)], waiting: [waiting], written: [] })
  })

  it('should put nothing aside for a record that decodes whole', () => {
    save(SAVED)
    listeners['ready']?.()
    expect(storage.has(UNDECODABLE_STORAGE_KEY)).toBe(false)
  })
})
