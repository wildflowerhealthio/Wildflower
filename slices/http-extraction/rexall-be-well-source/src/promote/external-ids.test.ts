import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { MedicationDispense, MedicationRequest } from '@wildflowerhealthio/fhir-r4/resources'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { CarebookIdentifierSystem } from '../carebook.ts'
import { promoteMedicationDispense } from './medication-dispense.ts'
import { promoteMedicationRequest } from './medication-request.ts'

const decodeIdentifiers = Schema.decodeUnknownSync(
  Schema.Array(IdentifierAndReference.IdentifierSchema)
)

/** What carebook sends: both external ids, one with a `use` of its own, then an id in a system promotion does not know. */
const CAREBOOK_IDENTIFIERS = decodeIdentifiers([
  { system: CarebookIdentifierSystem.MedicationRequestExternalId, value: 'EX-1', use: 'official' },
  { system: CarebookIdentifierSystem.MedicationRequestExternalAuthorizingId, value: 'AUTH-1' },
  { system: 'http://example.org/another-id', value: 'OTHER-1' },
])

/** The same ids, the external ones labelled and in no system. */
const PROMOTED_IDENTIFIERS = decodeIdentifiers([
  { type: { text: 'External id' }, value: 'EX-1', use: 'official' },
  { type: { text: 'External authorizing id' }, value: 'AUTH-1' },
  { system: 'http://example.org/another-id', value: 'OTHER-1' },
])

describe('external ids', () => {
  it('should be labelled and in no system on a request, any other identifier as carebook wrote it', () => {
    const promoted = promoteMedicationRequest({
      ...MedicationRequest.empty,
      identifier: CAREBOOK_IDENTIFIERS,
    })

    expect(promoted.identifier).toStrictEqual(PROMOTED_IDENTIFIERS)
  })

  it('should be labelled and in no system on a dispense, any other identifier as carebook wrote it', () => {
    const promoted = promoteMedicationDispense({
      ...MedicationDispense.empty,
      identifier: CAREBOOK_IDENTIFIERS,
    })

    expect(promoted.identifier).toStrictEqual(PROMOTED_IDENTIFIERS)
  })
})
