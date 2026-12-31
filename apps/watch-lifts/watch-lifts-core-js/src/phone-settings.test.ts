import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as FinishedWorkout from './finished-workout.ts'
import * as LiftSettings from './lift-settings.ts'
import { phoneKeptArbitrary } from './phone-kept.test-helpers.ts'
import * as PhoneSettings from './phone-settings.ts'
import type * as Session from './session.ts'

const settingsArbitrary = Arbitrary.make(LiftSettings.Schema)
const savedArbitrary = Arbitrary.make(LiftSettings.SavedSchema)

/** The `webviewclosed` response for `json`, as the configuration page hands it back. */
const responseFor = (json: string): string => encodeURIComponent(json)

const SAVED: PhoneSettings.Saved = {
  lifterNames: ['Salk', 'Curie'],
  weights: [
    [135, 95, 85, 65, 185],
    [115, 75, 70, 55, 155],
  ],
  sessionId: '0123456789abcdef',
}

/** The session `saved` make; throws on a refusal. */
const sessionOf = (saved: PhoneSettings.Saved): Session.Type => {
  const session = PhoneSettings.toSession(saved, saved.sessionId)
  if ('kind' in session) {
    throw new Error(`Not a session: ${session.kind}`)
  }
  return session
}

/** What the phone keeps once the page has saved `saved`. */
const keptAfterSaving = (saved: PhoneSettings.Saved): PhoneSettings.Kept => ({
  lifterNames: saved.lifterNames,
  weights: saved.weights,
  sent: [sessionOf(saved)],
  waiting: [],
  written: [],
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

/** A value that is not a weight the settings accept. */
const notAWeightArbitrary = fc.oneof(
  fc.integer({ min: PhoneSettings.MAX_WEIGHT + 1 }),
  fc.integer({ max: -1 }),
  fc.double({ noNaN: true, noInteger: true }),
  fc.constantFrom<unknown>('60', null, true, {}, [])
)

describe('decodeResponse', () => {
  // The wire contract: what the configuration page's toSavedJson writes is
  // what the watchapp decodes, field for field.
  it('should decode whatever the configuration page saves', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        expect(PhoneSettings.decodeResponse(responseFor(LiftSettings.toSavedJson(saved)))).toEqual(
          saved
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should drop fields the saved settings do not carry', () => {
    fc.assert(
      fc.property(savedArbitrary, fc.string(), (saved, extra) => {
        const json = JSON.stringify({ ...saved, extra })
        expect(PhoneSettings.decodeResponse(responseFor(json))).toEqual(saved)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should reject any weight that is not a whole number from 0 to 999', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: PhoneSettings.LIFTER_COUNT - 1 }),
        fc.nat({ max: PhoneSettings.EXERCISES.length - 1 }),
        notAWeightArbitrary,
        (lifter, exercise, value) => {
          const weights = SAVED.weights.map((row, l) =>
            row.map((weight, e) => (l === lifter && e === exercise ? value : weight))
          )
          expect(() =>
            PhoneSettings.decodeResponse(responseFor(JSON.stringify({ ...SAVED, weights })))
          ).toThrow(`weights[${lifter}][${exercise}]`)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should reject a row too short or too long', () => {
    fc.assert(
      fc.property(
        fc.nat({ max: PhoneSettings.LIFTER_COUNT - 1 }),
        fc.array(fc.nat({ max: PhoneSettings.MAX_WEIGHT }), { maxLength: 8 }),
        (lifter, row) => {
          fc.pre(row.length !== PhoneSettings.EXERCISES.length)
          const weights = SAVED.weights.map((original, l) => (l === lifter ? row : original))
          expect(() =>
            PhoneSettings.decodeResponse(responseFor(JSON.stringify({ ...SAVED, weights })))
          ).toThrow(`weights[${lifter}]`)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it.each([
    ['no weights', { weights: undefined }, 'weights'],
    ['a row too few', { weights: [SAVED.weights[0]] }, 'weights'],
    ['a row too many', { weights: [...SAVED.weights, [1, 2, 3, 4, 5]] }, 'weights'],
    ['weights that are not rows', { weights: 'heavy' }, 'weights'],
    ['no names', { lifterNames: undefined }, 'lifterNames'],
    ['one name', { lifterNames: ['Salk'] }, 'lifterNames'],
    ['an empty name', { lifterNames: ['Salk', ''] }, 'lifterNames[1]'],
    ['a name with a space before it', { lifterNames: [' Salk', 'Curie'] }, 'lifterNames[0]'],
    ['a name that is not text', { lifterNames: ['Salk', 7] }, 'lifterNames[1]'],
    ['no session id', { sessionId: undefined }, 'sessionId'],
    ['a session id that is not sixteen hex digits', { sessionId: 'today' }, 'sessionId'],
  ])('should reject saved settings with %s', (_, change, named) => {
    expect(() =>
      PhoneSettings.decodeResponse(responseFor(JSON.stringify({ ...SAVED, ...change })))
    ).toThrow(named)
  })

  it('should reject JSON that is not an object', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.array(fc.jsonValue()),
          fc.string(),
          fc.double({ noNaN: true }),
          fc.constant(null)
        ),
        (value) => {
          expect(() => PhoneSettings.decodeResponse(responseFor(JSON.stringify(value)))).toThrow()
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should reject a response that is not JSON', () => {
    expect(() => PhoneSettings.decodeResponse(responseFor('{"weights":'))).toThrow()
  })
})

describe('afterResponse', () => {
  it('should keep the settings the page saves, and the session they make under the id it minted', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        expect(
          PhoneSettings.afterResponse(
            PhoneSettings.NOTHING_SAVED,
            responseFor(LiftSettings.toSavedJson(saved))
          )
        ).toEqual(keptAfterSaving(saved))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep a session made from records whole, beside the settings as they were', () => {
    expect(
      PhoneSettings.afterResponse(
        keptAfterSaving(SAVED),
        responseFor(PhoneSettings.toSessionResponse(SESSION_OF_RECORDS, []))
      )
    ).toStrictEqual({
      lifterNames: SAVED.lifterNames,
      weights: SAVED.weights,
      sent: [sessionOf(SAVED), SESSION_OF_RECORDS],
      waiting: [],
      written: [],
    })
  })

  it.each([
    ['a session that is not one', { session: { ...SESSION_OF_RECORDS, lifters: [] } }],
    ['a session and nothing in it', { session: null }],
    ['neither a session nor settings', { saved: true }],
  ])('should throw on a response with %s', (_, response) => {
    expect(() =>
      PhoneSettings.afterResponse(
        PhoneSettings.NOTHING_SAVED,
        responseFor(JSON.stringify(response))
      )
    ).toThrow()
  })
})

/** Salk's finished workout of `SESSION_OF_RECORDS`, as the phone keeps it waiting. */
const WAITING_OF_RECORDS: FinishedWorkout.Waiting = {
  session: SESSION_OF_RECORDS,
  finishedWorkout: {
    sessionId: SESSION_OF_RECORDS.id,
    lifterIndex: 0,
    startedAt: 1_800_000_000,
    endedAt: 1_800_002_940,
    setRepsByExerciseIndex: SESSION_OF_RECORDS.exercises.map(() => [5]),
    setTimesByExerciseIndex: SESSION_OF_RECORDS.exercises.map(() => [
      { enteredAt: 1_800_000_060, tookSeconds: 40 },
    ]),
    warmUpTimesByExerciseIndex: SESSION_OF_RECORDS.exercises.map(() => null),
    heartRate: { everySeconds: 5, samplesHex: '5a5f00' },
  },
}

describe('what a response keeps of the sessions sent before', () => {
  it('should keep every session sent, the last the latest, and the finished workouts as they were', () => {
    // Arrange
    const kept: PhoneSettings.Kept = {
      ...PhoneSettings.DEFAULT,
      sent: [SESSION_OF_RECORDS],
      waiting: [WAITING_OF_RECORDS],
      written: [],
    }

    // Act
    const afterSaving = PhoneSettings.afterResponse(
      kept,
      responseFor(LiftSettings.toSavedJson(SAVED))
    )

    // Assert
    expect(afterSaving).toStrictEqual({
      lifterNames: SAVED.lifterNames,
      weights: SAVED.weights,
      sent: [SESSION_OF_RECORDS, sessionOf(SAVED)],
      waiting: [WAITING_OF_RECORDS],
      written: [],
    })
  })
})

describe('a response naming workouts written', () => {
  const waitingTwice: PhoneSettings.Kept = {
    ...PhoneSettings.DEFAULT,
    sent: [SESSION_OF_RECORDS],
    waiting: [
      WAITING_OF_RECORDS,
      {
        session: sessionOf(SAVED),
        finishedWorkout: {
          ...WAITING_OF_RECORDS.finishedWorkout,
          sessionId: SAVED.sessionId,
          setRepsByExerciseIndex: [[5]],
          setTimesByExerciseIndex: [[null]],
        },
      },
    ],
    written: [],
  }

  it('should forget only the workouts it names, and remember they were written', () => {
    expect(
      PhoneSettings.afterResponse(
        waitingTwice,
        responseFor(PhoneSettings.toWrittenResponse([WAITING_OF_RECORDS.finishedWorkout]))
      )
    ).toStrictEqual({
      ...waitingTwice,
      waiting: waitingTwice.waiting.slice(1),
      written: [{ sessionId: SESSION_OF_RECORDS.id, lifterIndex: 0 }],
    })
  })

  it('should keep the session sent beside them as the last', () => {
    // Arrange
    const nextSession: Session.OfRecords = { ...SESSION_OF_RECORDS, id: '00000000000000aa' }

    // Act
    const kept = PhoneSettings.afterResponse(
      waitingTwice,
      responseFor(
        PhoneSettings.toSessionResponse(nextSession, [WAITING_OF_RECORDS.finishedWorkout])
      )
    )

    // Assert
    expect(kept.sent.at(-1)).toStrictEqual(nextSession)
    expect(kept.waiting).toStrictEqual(waitingTwice.waiting.slice(1))
    expect(FinishedWorkout.sessionToSend(kept)).toStrictEqual(nextSession)
  })

  it('should throw, forgetting nothing, on an id that is not one', () => {
    expect(() =>
      PhoneSettings.afterResponse(
        waitingTwice,
        responseFor(JSON.stringify({ written: [{ sessionId: 'nope', lifterIndex: 0 }] }))
      )
    ).toThrow()
  })
})

describe('withWorkouts', () => {
  it('should keep the sessions and finished workouts given beside the settings as they were', () => {
    fc.assert(
      fc.property(phoneKeptArbitrary, (workouts) => {
        expect(PhoneSettings.withWorkouts(keptAfterSaving(SAVED), workouts)).toStrictEqual({
          lifterNames: SAVED.lifterNames,
          weights: SAVED.weights,
          sent: workouts.sent,
          waiting: workouts.waiting,
          written: workouts.written,
        })
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})

/** What `stored` decodes to, all of it. */
const keptWhole = (stored: string): PhoneSettings.Kept => {
  const { kept, undecodable } = PhoneSettings.decodeStored(stored)
  expect(undecodable).toEqual([])
  return kept
}

/** What `decodeStored` gives for a record all of which decodes to `kept`. */
const whole = (kept: PhoneSettings.Kept): PhoneSettings.Decoded => ({ kept, undecodable: [] })

describe('decodeStored', () => {
  it('should read back whatever was kept: the settings, every session sent and the finished workouts', () => {
    fc.assert(
      fc.property(settingsArbitrary, phoneKeptArbitrary, (settings, workouts) => {
        const kept = PhoneSettings.withWorkouts(
          { ...PhoneSettings.NOTHING_SAVED, ...settings },
          workouts
        )

        expect(PhoneSettings.decodeStored(PhoneSettings.toStored(kept))).toStrictEqual(whole(kept))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  // What the build before every session sent was kept stored: the settings
  // and the one session last sent, whole.
  it('should decode a record of the one session last sent as that session sent, ids and all, with no finished workout', () => {
    expect(
      keptWhole(JSON.stringify({ ...PhoneSettings.DEFAULT, session: SESSION_OF_RECORDS }))
    ).toStrictEqual({
      ...PhoneSettings.DEFAULT,
      sent: [SESSION_OF_RECORDS],
      waiting: [],
      written: [],
    })
  })

  it('should decode a record of no session last sent as no session sent', () => {
    expect(keptWhole(JSON.stringify({ ...PhoneSettings.DEFAULT, session: null }))).toStrictEqual(
      PhoneSettings.NOTHING_SAVED
    )
  })

  it('should decode what a save stored', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        const stored = PhoneSettings.toStored(
          PhoneSettings.afterResponse(
            PhoneSettings.NOTHING_SAVED,
            responseFor(LiftSettings.toSavedJson(saved))
          )
        )
        expect(PhoneSettings.decodeStored(stored)).toEqual(whole(keptAfterSaving(saved)))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should decode a session made from records with the ids it was stored with', () => {
    const kept: PhoneSettings.Kept = {
      ...PhoneSettings.DEFAULT,
      sent: [SESSION_OF_RECORDS],
      waiting: [],
      written: [],
    }

    expect(PhoneSettings.decodeStored(PhoneSettings.toStored(kept))).toStrictEqual(whole(kept))
  })

  // What the build before sessions were kept whole stored: the settings and
  // the id of the session they make.
  it('should make the session again from settings stored with its id alone', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        expect(PhoneSettings.decodeStored(JSON.stringify(saved))).toEqual(
          whole(keptAfterSaving(saved))
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should decode settings stored with no session id as having no session', () => {
    expect(keptWhole(JSON.stringify({ ...PhoneSettings.DEFAULT, sessionId: null }))).toEqual(
      PhoneSettings.NOTHING_SAVED
    )
  })

  it('should decode nothing saved as it was stored', () => {
    expect(keptWhole(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))).toEqual(
      PhoneSettings.NOTHING_SAVED
    )
  })

  // What the build before lifters had names kept: the weights alone.
  it('should decode weights stored alone, with the default names and no session', () => {
    expect(keptWhole(JSON.stringify({ weights: SAVED.weights }))).toEqual({
      lifterNames: PhoneSettings.DEFAULT.lifterNames,
      weights: SAVED.weights,
      sent: [],
      waiting: [],
      written: [],
    })
  })

  const NOTHING_OF_WORKOUTS = { sent: [], waiting: [], written: [] }

  it.each([
    ['text that is not JSON', '{"weights":', PhoneSettings.NOTHING_SAVED, ['the record']],
    [
      'JSON that is not an object',
      JSON.stringify(SAVED.weights),
      PhoneSettings.NOTHING_SAVED,
      ['the record'],
    ],
    [
      'no weights',
      JSON.stringify({ lifterNames: SAVED.lifterNames }),
      PhoneSettings.NOTHING_SAVED,
      ['the settings'],
    ],
    [
      'a row of four weights',
      JSON.stringify({ weights: [[1, 2, 3, 4], SAVED.weights[1]] }),
      PhoneSettings.NOTHING_SAVED,
      ['the settings'],
    ],
    [
      'a weight over 999',
      JSON.stringify({ weights: [[1000, 2, 3, 4, 5], SAVED.weights[1]] }),
      PhoneSettings.NOTHING_SAVED,
      ['the settings'],
    ],
    [
      'an empty name, and with it the session those settings were to make',
      JSON.stringify({ ...SAVED, lifterNames: ['', 'Curie'] }),
      PhoneSettings.NOTHING_SAVED,
      ['the settings', 'sessionId'],
    ],
    [
      'a session id of another shape',
      JSON.stringify({ ...SAVED, sessionId: 7 }),
      { lifterNames: SAVED.lifterNames, weights: SAVED.weights, ...NOTHING_OF_WORKOUTS },
      ['session'],
    ],
    [
      'a session that is not one',
      JSON.stringify({ ...PhoneSettings.DEFAULT, session: { ...SESSION_OF_RECORDS, unit: 'st' } }),
      PhoneSettings.NOTHING_SAVED,
      ['session'],
    ],
    [
      'sessions sent with no list of finished workouts',
      JSON.stringify({ ...PhoneSettings.DEFAULT, sent: [SESSION_OF_RECORDS] }),
      { ...PhoneSettings.DEFAULT, sent: [SESSION_OF_RECORDS], waiting: [], written: [] },
      ['waiting', 'written'],
    ],
  ])(
    'should name %s as not decodable, keep the rest, and not throw',
    (_, stored, kept, undecodable) => {
      expect(PhoneSettings.decodeStored(stored)).toStrictEqual({ kept, undecodable })
    }
  )

  // The stored value holds the phone's only copy of the finished workouts.
  it('should keep every session and finished workout that decodes beside ones that do not, and beside settings that do not', () => {
    const stored = JSON.stringify({
      lifterNames: ['', 'Curie'],
      weights: SAVED.weights,
      sent: [{ ...SESSION_OF_RECORDS, unit: 'st' }, SESSION_OF_RECORDS],
      waiting: [
        { session: SESSION_OF_RECORDS },
        WAITING_OF_RECORDS,
        {
          ...WAITING_OF_RECORDS,
          finishedWorkout: { ...WAITING_OF_RECORDS.finishedWorkout, lifterIndex: 1 },
        },
      ],
      written: [
        { sessionId: 'monday', lifterIndex: 0 },
        { sessionId: SESSION_OF_RECORDS.id, lifterIndex: 0 },
      ],
    })

    expect(PhoneSettings.decodeStored(stored)).toStrictEqual({
      kept: {
        ...PhoneSettings.DEFAULT,
        sent: [SESSION_OF_RECORDS],
        waiting: [WAITING_OF_RECORDS],
        written: [{ sessionId: SESSION_OF_RECORDS.id, lifterIndex: 0 }],
      },
      undecodable: ['the settings', 'sent[0]', 'waiting[0]', 'waiting[2]', 'written[0]'],
    })
  })

  it('should never throw, whatever is stored', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json()), (stored) => {
        expect(() => PhoneSettings.decodeStored(stored)).not.toThrow()
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('configurationUrl', () => {
  it('should carry the settings as the JSON the page decodes, in its weights parameter', () => {
    fc.assert(
      fc.property(settingsArbitrary, (settings) => {
        // Act
        const url = new URL(
          PhoneSettings.configurationUrl('https://example.test/lifts/', settings, [])
        )

        // Assert
        expect(url.origin + url.pathname).toBe('https://example.test/lifts/')
        const json = url.searchParams.get(PhoneSettings.PARAM) ?? ''
        expect(json).toBe(LiftSettings.toJson(settings))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should leave the session id out when given what the phone keeps', () => {
    expect(PhoneSettings.configurationUrl('https://example.test/', SAVED, [])).toBe(
      PhoneSettings.configurationUrl(
        'https://example.test/',
        { lifterNames: SAVED.lifterNames, weights: SAVED.weights },
        []
      )
    )
  })

  it('should carry the waiting workouts in the fragment, which no server is sent', () => {
    fc.assert(
      fc.property(settingsArbitrary, phoneKeptArbitrary, (settings, { waiting }) => {
        // Act
        const url = new URL(
          PhoneSettings.configurationUrl('https://example.test/lifts/', settings, waiting)
        )

        // Assert
        expect([...url.searchParams.keys()]).toStrictEqual([PhoneSettings.PARAM])
        const json = new URLSearchParams(url.hash.slice(1)).get(PhoneSettings.WAITING_PARAM)
        expect(json === null).toBe(waiting.length === 0)
        expect(FinishedWorkout.decodeWaitingJson(json ?? '[]')).toStrictEqual({
          waiting,
          undecodable: [],
        })
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should open the page with the defaults', () => {
    expect(PhoneSettings.configurationUrl('https://example.test/', PhoneSettings.DEFAULT, [])).toBe(
      'https://example.test/?weights=' +
        encodeURIComponent(
          '{"lifterNames":["Lifter 1","Lifter 2"],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}'
        )
    )
  })
})

describe('toSession', () => {
  it('should make both lifters a session of the five exercises, in pounds on a 45 lb bar', () => {
    const fiveByFive = { sets: 5, reps: 5 }
    expect(PhoneSettings.toSession(SAVED, SAVED.sessionId)).toEqual({
      id: '0123456789abcdef',
      unit: '[lb_av]',
      barWeight: 45,
      lifters: [{ name: 'Salk' }, { name: 'Curie' }],
      exercises: [
        {
          exerciseId: 'squat',
          name: 'Squat',
          planned: [
            { load: 135, ...fiveByFive },
            { load: 115, ...fiveByFive },
          ],
        },
        {
          exerciseId: 'bench-press',
          name: 'Bench Press',
          planned: [
            { load: 95, ...fiveByFive },
            { load: 75, ...fiveByFive },
          ],
        },
        {
          exerciseId: 'bent-over-row',
          name: 'Bent Over Row',
          planned: [
            { load: 85, ...fiveByFive },
            { load: 70, ...fiveByFive },
          ],
        },
        {
          exerciseId: 'overhead-press',
          name: 'Overhead Press',
          planned: [
            { load: 65, ...fiveByFive },
            { load: 55, ...fiveByFive },
          ],
        },
        {
          exerciseId: 'deadlift',
          name: 'Deadlift',
          planned: [
            { load: 185, sets: 1, reps: 5 },
            { load: 155, sets: 1, reps: 5 },
          ],
        },
      ],
    })
  })

  it('should make a session of any settings the page saves', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        expect(PhoneSettings.toSession(saved, saved.sessionId)).not.toHaveProperty('kind')
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
