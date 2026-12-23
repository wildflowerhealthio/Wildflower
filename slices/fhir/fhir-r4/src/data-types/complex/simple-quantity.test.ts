import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as SimpleQuantity from './simple-quantity.ts'

describe('FhirR4SimpleQuantity', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(SimpleQuantity.Schema), (quantity) => {
        const fhir = Schema.encodeSync(SimpleQuantity.Schema)(quantity)
        const decoded = Schema.decodeSync(SimpleQuantity.Schema)(fhir)
        expect(decoded).toSchemaEqual(SimpleQuantity.Schema, quantity)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
