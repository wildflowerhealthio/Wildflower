import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { ageOn, asOfArbitrary, personArbitrary } from '../test-helpers.ts'
import * as Person from './person.ts'

const personArb = personArbitrary('someone')

describe('Person.birthDateOf', () => {
  test('property: the person is `age` on the as-of day', () => {
    fc.assert(
      fc.property(personArb, asOfArbitrary, (person, asOf) => {
        expect(ageOn(Person.birthDateOf(person, asOf), asOf)).toBe(person.age)
      }),
      { numRuns: numRunsFor({ base: 300 }) }
    )
  })

  test('property: a generated person is born in 1900 or later, as the importer expects', () => {
    fc.assert(
      fc.property(personArb, asOfArbitrary, (person, asOf) => {
        expect(DateTime.toPartsUtc(Person.birthDateOf(person, asOf)).year).toBeGreaterThanOrEqual(
          1900
        )
      }),
      { numRuns: numRunsFor({ base: 300 }) }
    )
  })

  test('property: depends only on the as-of calendar day', () => {
    fc.assert(
      fc.property(
        personArb,
        asOfArbitrary,
        fc.integer({ min: 0, max: 86_399_999 }),
        (person, asOf, millisIntoDay) => {
          const sameDay = DateTime.add(DateTime.startOf(asOf, 'day'), { millis: millisIntoDay })
          expect(Person.birthDateOf(person, sameDay)).toEqual(Person.birthDateOf(person, asOf))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
