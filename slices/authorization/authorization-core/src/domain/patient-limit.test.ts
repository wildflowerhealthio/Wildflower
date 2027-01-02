import { Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { PatientLimit } from './index.ts'

describe('PatientLimit', () => {
  test.each<PatientLimit.Type>([
    { kind: 'anyone' },
    { kind: 'patients', ids: ['lovelace', 'hopper'] },
    PatientLimit.nobody,
  ])('reads %j as the server sends it', (wire) => {
    expect(Schema.decodeUnknownSync(PatientLimit.Schema)(wire)).toEqual(wire)
  })

  test('a limit of patients without its ids does not decode', () => {
    expect(() => Schema.decodeUnknownSync(PatientLimit.Schema)({ kind: 'patients' })).toThrow()
  })

  test.each<[PatientLimit.Type, boolean]>([
    [{ kind: 'anyone' }, true],
    [PatientLimit.onlyPatient('lovelace'), true],
    [PatientLimit.onlyPatient('hopper'), false],
    [PatientLimit.nobody, false],
  ])('%j admits lovelace: %s', (limit, expected) => {
    expect(PatientLimit.admits(limit, 'lovelace')).toBe(expected)
  })

  test.each<[PatientLimit.Type, PatientLimit.Type, boolean]>([
    [PatientLimit.anyone, PatientLimit.anyone, false],
    [PatientLimit.onlyPatient('lovelace'), PatientLimit.anyone, false],
    [PatientLimit.anyone, PatientLimit.onlyPatients(['lovelace', 'hopper']), true],
    [PatientLimit.onlyPatients(['lovelace', 'hopper']), PatientLimit.onlyPatient('lovelace'), true],
    [
      PatientLimit.onlyPatient('lovelace'),
      PatientLimit.onlyPatients(['hopper', 'lovelace']),
      false,
    ],
    [PatientLimit.nobody, PatientLimit.nobody, false],
    [PatientLimit.onlyPatient('lovelace'), PatientLimit.nobody, true],
  ])('%j admits somebody %j does not: %s', (limit, other, expected) => {
    expect(PatientLimit.admitsSomeoneOutside(limit, other)).toBe(expected)
  })

  test.each<[PatientLimit.Type, PatientLimit.Type, PatientLimit.Type]>([
    [PatientLimit.anyone, PatientLimit.anyone, PatientLimit.nobody],
    [PatientLimit.onlyPatient('lovelace'), PatientLimit.anyone, PatientLimit.nobody],
    [PatientLimit.anyone, PatientLimit.onlyPatient('lovelace'), PatientLimit.anyone],
    [
      PatientLimit.onlyPatients(['turing', 'lovelace', 'hopper']),
      PatientLimit.onlyPatient('lovelace'),
      PatientLimit.onlyPatients(['turing', 'hopper']),
    ],
    [
      PatientLimit.onlyPatient('lovelace'),
      PatientLimit.onlyPatient('lovelace'),
      PatientLimit.nobody,
    ],
  ])('of whom %j admits, %j leaves out %j', (limit, other, outside) => {
    expect(PatientLimit.admittedOutside(limit, other)).toEqual(outside)
    expect(PatientLimit.admitsSomeoneOutside(limit, other)).toBe(
      outside.kind === 'anyone' || outside.ids.length > 0
    )
  })
})
