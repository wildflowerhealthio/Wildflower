import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as PickableType from './pickable-type.ts'
import { incomingRecordOf, tyraWire } from './plan.test-helpers.ts'

describe('PickableType.ofRecord', () => {
  it('gives a Patient’s or a Practitioner’s type, and none for any other', () => {
    expect([
      PickableType.ofRecord(incomingRecordOf(tyraWire(), 'Tyra Banks')),
      PickableType.ofRecord(
        incomingRecordOf({ resourceType: 'Practitioner', name: [{ family: 'Brown' }] }, 'Brown')
      ),
      PickableType.ofRecord(
        incomingRecordOf(
          { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
          'Weight'
        )
      ),
    ]).toEqual([Option.some('Patient'), Option.some('Practitioner'), Option.none()])
  })
})
