import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Either, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiftSettings from './lift-settings.ts'
import { sessionArb } from './lifting-session.test-helpers.ts'
import * as PhoneSettings from './phone-settings.ts'
import * as SessionHandoff from './session-handoff.ts'

const settingsArbitrary = Arbitrary.make(LiftSettings.Schema)

describe('toJson', () => {
  // The wire contract with the watchapp as it is today: a hand-off that
  // carries a session still decodes there as the weights alone.
  it('should decode in the PebbleKit JS as the weights it carries', () => {
    fc.assert(
      fc.property(settingsArbitrary, sessionArb, (settings, session) => {
        const response = encodeURIComponent(SessionHandoff.toJson({ ...settings, session }))

        expect(PhoneSettings.decodeResponse(response)).toEqual(settings)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('fromJson', () => {
  it('should read back whatever toJson writes', () => {
    fc.assert(
      fc.property(settingsArbitrary, sessionArb, (settings, session) => {
        const handoff = { ...settings, session }

        expect(SessionHandoff.fromJson(SessionHandoff.toJson(handoff))).toStrictEqual(
          Either.right(handoff)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should refuse the weights alone', () => {
    expect(Either.isLeft(SessionHandoff.fromJson(LiftSettings.toJson(LiftSettings.DEFAULT)))).toBe(
      true
    )
  })
})
