import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FHIR_ID_MAX_LENGTH, FHIR_ID_PATTERN, IdSchema } from '../index.ts'

const RUNS = numRunsFor({ base: 100 })

const ID_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-.'.split('')

/** A string of between `minLength` and `maxLength` characters an `id` may have. */
const idCharactersArb = (lengths: {
  readonly minLength: number
  readonly maxLength: number
}): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...ID_CHARACTERS), { ...lengths, size: 'max' })
    .map((characters) => characters.join(''))

const idArb = idCharactersArb({ minLength: 1, maxLength: 64 })

/** A character an `id` may not have. */
const otherCharacterArb = fc
  .string({ minLength: 1, maxLength: 1 })
  .filter((character) => !ID_CHARACTERS.includes(character))

const isId = Schema.is(IdSchema)

describe('IdSchema', () => {
  it('should accept 1 to 64 letters, digits, hyphens and dots', () => {
    fc.assert(
      fc.property(idArb, (id) => {
        expect(isId(id)).toBe(true)
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse no characters, and more than 64', () => {
    expect(FHIR_ID_MAX_LENGTH).toBe(64)
    expect(isId('')).toBe(false)
    fc.assert(
      fc.property(idCharactersArb({ minLength: 65, maxLength: 100 }), (tooLong) => {
        expect(isId(tooLong)).toBe(false)
      }),
      { numRuns: RUNS }
    )
  })

  it('should refuse any other character, wherever it is', () => {
    fc.assert(
      fc.property(
        idCharactersArb({ minLength: 0, maxLength: 30 }),
        otherCharacterArb,
        idCharactersArb({ minLength: 0, maxLength: 30 }),
        (before, otherCharacter, after) => {
          expect(isId(`${before}${otherCharacter}${after}`)).toBe(false)
        }
      ),
      { numRuns: RUNS }
    )
  })
})

describe('FHIR_ID_PATTERN', () => {
  it('should read an id out of a larger pattern', () => {
    fc.assert(
      fc.property(idArb, (id) => {
        expect(new RegExp(`^Patient/(${FHIR_ID_PATTERN})$`).exec(`Patient/${id}`)?.[1]).toBe(id)
      }),
      { numRuns: RUNS }
    )
  })
})
