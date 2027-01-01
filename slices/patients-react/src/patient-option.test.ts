import { expect, test } from 'vite-plus/test'

import { patientOptionLineOf } from './index.ts'

test.each([
  [{ id: 'lovelace', displayName: 'Ada Lovelace' }, 'Ada Lovelace'],
  [
    { id: 'lovelace', displayName: 'Ada Lovelace', birthDate: '1815-12-10' },
    'Ada Lovelace · born 1815-12-10',
  ],
])('%j reads %s', (patient, line) => {
  expect(patientOptionLineOf(patient)).toBe(line)
})
