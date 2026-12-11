import { describe, expect, it } from 'vite-plus/test'

import {
  batchOf,
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import * as RecordText from './record-text.ts'

describe('RecordText.fileTitleOf', () => {
  it('is the name of the file the record came from', () => {
    const record = incomingRecordOf(tyraWire(), 'Patient/p-1', 'b.har')
    const batch = batchOf(planOfEntries([needingDecision(record, [])]))

    expect(RecordText.fileTitleOf(batch, record)).toBe('b.har')
  })
})

describe('RecordText.statedIdentityFieldsOf', () => {
  it("lists a Patient's name, birth date and gender, each one she states, in that order", () => {
    const stated = storedOf({ ...tyraWire({ gender: 'female' }), id: 's-1' })
    const nameOnly = storedOf({ ...tyraWire({ birthDate: undefined }), id: 's-2' })

    expect([
      RecordText.statedIdentityFieldsOf(stated),
      RecordText.statedIdentityFieldsOf(nameOnly),
    ]).toEqual([['name', 'birthDate', 'gender'], ['name']])
  })

  it("lists a Practitioner's name, and nothing for another type", () => {
    const practitioner = storedOf({
      resourceType: 'Practitioner',
      id: 'pr-1',
      name: [{ text: 'Dr. Brown' }],
      gender: 'male',
    })
    const observation = storedOf({
      resourceType: 'Observation',
      id: 'o-1',
      status: 'final',
      code: { text: 'Weight' },
    })

    expect([
      RecordText.statedIdentityFieldsOf(practitioner),
      RecordText.statedIdentityFieldsOf(observation),
    ]).toEqual([['name'], []])
  })
})
