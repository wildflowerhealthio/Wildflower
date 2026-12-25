import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiftSettings from './lift-settings.ts'
import * as PhoneSettings from './phone-settings.ts'
import type * as Session from './session.ts'

const settingsArbitrary = Arbitrary.make(LiftSettings.Schema)
const savedArbitrary = Arbitrary.make(LiftSettings.SavedSchema)

/** The `webviewclosed` response for `json`, as the configuration page hands it back. */
const responseFor = (json: string): string => encodeURIComponent(json)

const SAVED: PhoneSettings.Saved = {
  lifterNames: ['Ruth', 'Chloe'],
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

/** A session a signed-in page sends: Ruth alone, from her record. */
const SESSION_OF_RECORDS: Session.OfRecords = {
  id: 'fedcba9876543210',
  unit: 'kg',
  barWeight: 20,
  lifters: [{ name: 'Ruth', patientId: 'patient-ruth' }],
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
    ['one name', { lifterNames: ['Ruth'] }, 'lifterNames'],
    ['an empty name', { lifterNames: ['Ruth', ''] }, 'lifterNames[1]'],
    ['a name with a space before it', { lifterNames: [' Ruth', 'Chloe'] }, 'lifterNames[0]'],
    ['a name that is not text', { lifterNames: ['Ruth', 7] }, 'lifterNames[1]'],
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
        responseFor(PhoneSettings.toSessionResponse(SESSION_OF_RECORDS))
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

describe('decodeStored', () => {
  it('should decode what a save stored', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        const stored = PhoneSettings.toStored(
          PhoneSettings.afterResponse(
            PhoneSettings.NOTHING_SAVED,
            responseFor(LiftSettings.toSavedJson(saved))
          )
        )
        expect(PhoneSettings.decodeStored(stored)).toEqual(keptAfterSaving(saved))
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

    expect(PhoneSettings.decodeStored(PhoneSettings.toStored(kept))).toStrictEqual(kept)
  })

  // What the build before sessions were kept whole stored: the settings and
  // the id of the session they make.
  it('should make the session again from settings stored with its id alone', () => {
    fc.assert(
      fc.property(savedArbitrary, (saved) => {
        expect(PhoneSettings.decodeStored(JSON.stringify(saved))).toEqual(keptAfterSaving(saved))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should decode settings stored with no session id as having no session', () => {
    expect(
      PhoneSettings.decodeStored(JSON.stringify({ ...PhoneSettings.DEFAULT, sessionId: null }))
    ).toEqual(PhoneSettings.NOTHING_SAVED)
  })

  it('should decode nothing saved as it was stored', () => {
    expect(PhoneSettings.decodeStored(PhoneSettings.toStored(PhoneSettings.NOTHING_SAVED))).toEqual(
      PhoneSettings.NOTHING_SAVED
    )
  })

  // What the build before lifters had names kept: the weights alone.
  it('should decode weights stored alone, with the default names and no session', () => {
    expect(PhoneSettings.decodeStored(JSON.stringify({ weights: SAVED.weights }))).toEqual({
      lifterNames: PhoneSettings.DEFAULT.lifterNames,
      weights: SAVED.weights,
      sent: [],
      waiting: [],
      written: [],
    })
  })

  it.each([
    ['text that is not JSON', '{"weights":'],
    ['JSON that is not an object', JSON.stringify(SAVED.weights)],
    ['no weights', JSON.stringify({ lifterNames: SAVED.lifterNames })],
    ['a row of four weights', JSON.stringify({ weights: [[1, 2, 3, 4], SAVED.weights[1]] })],
    ['three rows of weights', JSON.stringify({ weights: [...SAVED.weights, SAVED.weights[0]] })],
    ['a weight over 999', JSON.stringify({ weights: [[1000, 2, 3, 4, 5], SAVED.weights[1]] })],
    ['an empty name', JSON.stringify({ ...SAVED, lifterNames: ['', 'Chloe'] })],
    ['a session id of another shape', JSON.stringify({ ...SAVED, sessionId: 7 })],
    [
      'a session that is not one',
      JSON.stringify({ ...PhoneSettings.DEFAULT, session: { ...SESSION_OF_RECORDS, unit: 'st' } }),
    ],
  ])('should read %s as not decodable, and not throw', (_, stored) => {
    expect(PhoneSettings.decodeStored(stored)).toBeNull()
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
        const url = new URL(PhoneSettings.configurationUrl('https://example.test/lifts/', settings))

        // Assert
        expect(url.origin + url.pathname).toBe('https://example.test/lifts/')
        const json = url.searchParams.get(PhoneSettings.PARAM) ?? ''
        expect(json).toBe(LiftSettings.toJson(settings))
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should leave the session id out when given what the phone keeps', () => {
    expect(PhoneSettings.configurationUrl('https://example.test/', SAVED)).toBe(
      PhoneSettings.configurationUrl('https://example.test/', {
        lifterNames: SAVED.lifterNames,
        weights: SAVED.weights,
      })
    )
  })

  it('should open the page with the defaults', () => {
    expect(PhoneSettings.configurationUrl('https://example.test/', PhoneSettings.DEFAULT)).toBe(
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
      lifters: [{ name: 'Ruth' }, { name: 'Chloe' }],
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
