import { expect, test } from 'vite-plus/test'

import { patientOptionLineOf, patientOptionOf } from './index.ts'

test.each([
  [{ id: 'lovelace', displayName: 'Ada Lovelace' }, 'Ada Lovelace'],
  [
    { id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' },
    'Ada Lovelace · born 1815-12-10',
  ],
])('%j reads %s', (patient, line) => {
  expect(patientOptionLineOf(patient)).toBe(line)
})

test.each([
  [
    { name: [{ given: ['Ada'], family: 'Lovelace' }], birthDate: '1815-12-10' },
    { id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' },
  ],
  [
    { name: [], birthDate: null },
    { id: 'lovelace', displayName: 'lovelace' },
  ],
])('a patient with %j is the option %j', (fields, option) => {
  expect(
    patientOptionOf({ resourceType: 'Patient', id: 'lovelace', gender: null, ...fields })
  ).toEqual(option)
})
