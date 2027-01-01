import { expect, test } from 'vite-plus/test'

import { tickedPatientIdsAfterToggle } from './ticked-patient-ids.ts'

const ticked = {
  listedPatientIds: ['lovelace', 'hopper', 'turing'],
  tickedPatientIds: ['turing', 'lovelace'],
  fixedPatientIds: ['lovelace'],
}

test.each([
  [
    "an unticked patient is ticked, in the list's order",
    'hopper',
    ['lovelace', 'hopper', 'turing'],
  ],
  ['a ticked patient is unticked', 'turing', ['lovelace']],
  ['a toggle reported for a fixed patient leaves them ticked', 'lovelace', ['lovelace', 'turing']],
])('%s', (_case, toggledPatientId, tickedAfter) => {
  expect(tickedPatientIdsAfterToggle(ticked, toggledPatientId)).toEqual(tickedAfter)
})

test('a fixed patient is ticked whether or not the ticked ids hold them', () => {
  expect(tickedPatientIdsAfterToggle({ ...ticked, tickedPatientIds: [] }, 'hopper')).toEqual([
    'lovelace',
    'hopper',
  ])
})
