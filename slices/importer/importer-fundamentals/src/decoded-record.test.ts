import { IdentifierAndReference, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Binary, Patient } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as DecodedRecord from './decoded-record.ts'

const decodePatient = Schema.decodeUnknownSync(withForbiddenId(Patient.Schema))
const decodeBinary = Schema.decodeUnknownSync(withForbiddenId(Binary.Schema))

const MRN_SYSTEM = 'https://source.example/sid/mrn'

describe('DecodedRecord.keyIdentifierOf', () => {
  it('is the first identifier, whatever follows it', () => {
    const patient = decodePatient({
      resourceType: 'Patient',
      identifier: [
        { system: MRN_SYSTEM, value: 'mrn-9' },
        { system: 'https://source.example/sid/chart', value: 'chart-2' },
      ],
    })

    expect(DecodedRecord.keyIdentifierOf(patient)).toEqual(
      Option.some(IdentifierAndReference.makeIdentifier(new URL(MRN_SYSTEM), 'mrn-9'))
    )
  })

  it.each([
    { name: 'no system', first: { value: 'no-system' } },
    { name: 'no value', first: { system: MRN_SYSTEM } },
  ])(
    'is none when the first identifier has $name, even if a later one is qualified',
    ({ first }) => {
      const patient = decodePatient({
        resourceType: 'Patient',
        identifier: [first, { system: MRN_SYSTEM, value: 'mrn-9' }],
      })

      expect(DecodedRecord.keyIdentifierOf(patient)).toEqual(Option.none())
    }
  )

  it('is none for a record with no identifier, and for a Binary, which has no identifier element', () => {
    expect(DecodedRecord.keyIdentifierOf(decodePatient({ resourceType: 'Patient' }))).toEqual(
      Option.none()
    )
    expect(
      DecodedRecord.keyIdentifierOf(
        decodeBinary({ resourceType: 'Binary', contentType: 'text/plain' })
      )
    ).toEqual(Option.none())
  })
})

describe('DecodedRecord.keyOf', () => {
  it('is the key identifier as its wire carries it, the system as a string', () => {
    const patient = decodePatient({
      resourceType: 'Patient',
      identifier: [{ system: MRN_SYSTEM, value: 'mrn-9' }],
    })

    expect(DecodedRecord.keyOf(patient)).toEqual(
      Option.some({ system: MRN_SYSTEM, value: 'mrn-9' })
    )
  })
})
