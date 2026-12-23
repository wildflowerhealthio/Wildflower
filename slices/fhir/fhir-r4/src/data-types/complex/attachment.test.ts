import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Attachment from './attachment.ts'

describe('FhirR4Attachment', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Attachment.Schema), (attachment) => {
        const fhir = Schema.encodeSync(Attachment.Schema)(attachment)
        const decoded = Schema.decodeSync(Attachment.Schema)(fhir)
        expect(decoded).toSchemaEqual(Attachment.Schema, attachment)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
