import { Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Patient from '../resources/patient/patient.ts'
import { withForbiddenId } from './without-id.ts'

describe('withForbiddenId', () => {
  const decodePatient = Schema.decodeUnknownEither(withForbiddenId(Patient.Schema))

  test('decodes a resource with no id, and fails one with an id or one the schema rejects', () => {
    expect(decodePatient({ resourceType: 'Patient', name: [{ text: 'Tyra Banks' }] })._tag).toBe(
      'Right'
    )
    expect(decodePatient({ resourceType: 'Patient', id: 'p-1' })._tag).toBe('Left')
    expect(decodePatient({ resourceType: 'Patient', gender: 'dragon' })._tag).toBe('Left')
  })
})
