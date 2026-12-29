import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Duration from './duration.ts'

describe('FhirR4Duration', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Duration.Schema), (duration) => {
        const fhir = Schema.encodeSync(Duration.Schema)(duration)
        const decoded = Schema.decodeSync(Duration.Schema)(fhir)
        expect(decoded).toSchemaEqual(Duration.Schema, duration)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Duration.isInUnitOfTime', () => {
  test('a value needs a code, and a code needs a value, the UCUM system and a unit of time', () => {
    expect(
      [
        { value: 30, code: 'd', system: 'http://unitsofmeasure.org' },
        { unit: 'days' },
        { code: 'wk', system: 'http://unitsofmeasure.org' },
        { value: 30, unit: 'days' },
        { value: 30, code: 'wk' },
        { value: 30, code: 'days', system: 'http://unitsofmeasure.org' },
        { value: 30, code: 'd', system: 'https://pharmacy.example/units' },
      ].map((wire) => Duration.isInUnitOfTime(Schema.decodeUnknownSync(Duration.Schema)(wire)))
    ).toEqual([true, true, false, false, false, false, false])
  })
})
