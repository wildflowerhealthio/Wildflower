import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vite-plus/test'

import * as Age from './age.ts'

describe('FhirR4Age', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Age.Schema), (age) => {
        const fhir = Schema.encodeSync(Age.Schema)(age)
        const decoded = Schema.decodeSync(Age.Schema)(fhir)
        expect(decoded).toSchemaEqual(Age.Schema, age)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
