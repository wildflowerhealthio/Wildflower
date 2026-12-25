import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Either, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as LiftSettings from './lift-settings.ts'
import * as PhoneSettings from './phone-settings.ts'

const settingsArbitrary = Arbitrary.make(LiftSettings.Schema)

const DEFAULT_JSON =
  '{"lifterNames":["Lifter 1","Lifter 2"],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}'

describe('Schema', () => {
  it('should accept the defaults', () => {
    expect(LiftSettings.fromJson(JSON.stringify(LiftSettings.DEFAULT))).toStrictEqual(
      Either.right(LiftSettings.DEFAULT)
    )
  })

  it('should generate a name and a row per lifter, and a weight per exercise', () => {
    fc.assert(
      fc.property(settingsArbitrary, (settings) => {
        expect(settings.lifterNames).toHaveLength(PhoneSettings.LIFTER_COUNT)
        expect(settings.weights).toHaveLength(PhoneSettings.LIFTER_COUNT)
        for (const row of settings.weights) {
          expect(row).toHaveLength(PhoneSettings.EXERCISES.length)
        }
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})

describe('toJson', () => {
  it('should write the names, then the weights lifter-major', () => {
    expect(LiftSettings.toJson(LiftSettings.DEFAULT)).toBe(DEFAULT_JSON)
  })
})

describe('toSavedJson', () => {
  it("should write the settings with the session's id", () => {
    expect(
      LiftSettings.toSavedJson({ ...LiftSettings.DEFAULT, sessionId: '0123456789abcdef' })
    ).toBe(`${DEFAULT_JSON.slice(0, -1)},"sessionId":"0123456789abcdef"}`)
  })

  it('should refuse an id that is not sixteen hex digits', () => {
    expect(() =>
      LiftSettings.toSavedJson({ ...LiftSettings.DEFAULT, sessionId: 'today' })
    ).toThrow()
  })
})

describe('fromJson', () => {
  it('should read back whatever toJson writes', () => {
    fc.assert(
      fc.property(settingsArbitrary, (settings) => {
        expect(LiftSettings.fromJson(LiftSettings.toJson(settings))).toStrictEqual(
          Either.right(settings)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  // An installed watchapp from before the lifters had names opens the page so.
  it('should read weights alone with the default names', () => {
    fc.assert(
      fc.property(settingsArbitrary, ({ weights }) => {
        expect(LiftSettings.fromJson(JSON.stringify({ weights }))).toStrictEqual(
          Either.right({ lifterNames: LiftSettings.DEFAULT.lifterNames, weights })
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  const withWeights = (weights: string): string =>
    `{"lifterNames":["Ruth","Chloe"],"weights":${weights}}`

  it.each([
    ['a weight over 999', withWeights('[[1000,50,50,50,85],[65,55,55,45,85]]')],
    ['a negative weight', withWeights('[[-5,50,50,50,85],[65,55,55,45,85]]')],
    ['a fractional weight', withWeights('[[62.5,50,50,50,85],[65,55,55,45,85]]')],
    ['a weight as text', withWeights('[["60",50,50,50,85],[65,55,55,45,85]]')],
    ['a short row', withWeights('[[60,50,50,50],[65,55,55,45,85]]')],
    ['one lifter', '{"lifterNames":["Ruth"],"weights":[[60,50,50,50,85]]}'],
    ['no weights', '{"lifterNames":["Ruth","Chloe"]}'],
    ['an empty name', '{"lifterNames":["Ruth",""],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}'],
    [
      'a name with a space after it',
      '{"lifterNames":["Ruth ","Chloe"],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}',
    ],
    ['text that is not JSON', 'weights'],
  ])('should refuse %s', (_, json) => {
    expect(Either.isLeft(LiftSettings.fromJson(json))).toBe(true)
  })
})
