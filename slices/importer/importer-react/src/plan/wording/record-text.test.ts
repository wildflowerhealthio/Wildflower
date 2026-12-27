import { describe, expect, it } from 'vite-plus/test'

import {
  batchOf,
  fileSetRecordsOf,
  incomingRecordOf,
  needingDecision,
  planOfEntries,
  probableMatch,
  recordOfFileSetRecords,
  storedOf,
  tyraWire,
} from '../plan.test-helpers.ts'
import * as RecordText from './record-text.ts'

describe('RecordText.fileTitleOf', () => {
  it('is the name of the file the record came from', () => {
    const record = incomingRecordOf(tyraWire(), 'Patient/p-1', 'b.har')
    const batch = batchOf(
      planOfEntries([
        needingDecision(record, [probableMatch(storedOf({ ...tyraWire(), id: 's-1' }))]),
      ])
    )

    expect(RecordText.fileTitleOf(batch, record)).toBe('b.har')
  })

  it('is the name of the file the resource of a record two files bring is taken from, not another file of the batch', () => {
    // Arrange — Tyra, by one identifier, brought by a.har then b.har, whose decoded resource prevails, and a Weight from c.har after both
    const tyra = recordOfFileSetRecords(
      fileSetRecordsOf(
        ['a.har', 'b.har'].map((fileName) =>
          incomingRecordOf(
            tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
            'Tyra',
            fileName
          )
        )
      )
    )
    const weight = incomingRecordOf(
      { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
      'Weight',
      'c.har'
    )
    const storedWeight = storedOf({
      resourceType: 'Observation',
      id: 's-2',
      status: 'final',
      code: { text: 'Weight' },
    })
    const batch = batchOf(
      planOfEntries([
        needingDecision(tyra, [probableMatch(storedOf({ ...tyraWire(), id: 's-1' }))]),
        needingDecision(weight, [probableMatch(storedWeight)]),
      ])
    )

    // Act
    const titles = [tyra, weight].map((record) => RecordText.fileTitleOf(batch, record))

    // Assert
    expect(titles).toEqual(['b.har', 'c.har'])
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
