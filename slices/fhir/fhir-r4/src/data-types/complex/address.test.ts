import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Address from './address.ts'

describe('FhirR4Address', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Address.Schema), (address) => {
        const fhir = Schema.encodeSync(Address.Schema)(address)
        const decoded = Schema.decodeSync(Address.Schema)(fhir)
        expect(decoded).toSchemaEqual(Address.Schema, address)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
