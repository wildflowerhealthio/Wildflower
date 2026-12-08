import { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Option, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import { incomingRecordOf, tyraWire } from '../plan.test-helpers.ts'
import * as ExistingRecordQuery from './existing-record-query.ts'

const birthdateOf = Schema.decodeSync(DateSearchParam.Schema)

describe('ExistingRecordQuery.fromSearchText', () => {
  it('asks for every record for blank text, whatever the type', () => {
    expect([
      ExistingRecordQuery.fromSearchText('Patient', ''),
      ExistingRecordQuery.fromSearchText('Practitioner', ' \t '),
    ]).toEqual([ExistingRecordQuery.Everything(), ExistingRecordQuery.Everything()])
  })

  it('asks for the Patients born on text typed as a date, at its precision, and by identifier too for a bare year', () => {
    expect(
      ['1990', '1990-01', ' 1990-01-02 '].map((text) =>
        ExistingRecordQuery.fromSearchText('Patient', text)
      )
    ).toEqual([
      ExistingRecordQuery.BornOn({
        birthdate: birthdateOf('1990'),
        words: ['1990'],
        identifier: Option.some('1990'),
      }),
      ExistingRecordQuery.BornOn({
        birthdate: birthdateOf('1990-01'),
        words: ['1990-01'],
        identifier: Option.none(),
      }),
      ExistingRecordQuery.BornOn({
        birthdate: birthdateOf('1990-01-02'),
        words: ['1990-01-02'],
        identifier: Option.none(),
      }),
    ])
  })

  it('asks for people by every word of a name, and by identifier for one word', () => {
    expect([
      ExistingRecordQuery.fromSearchText('Patient', ' Tyra  Banks '),
      ExistingRecordQuery.fromSearchText('Patient', 'tb-42'),
      ExistingRecordQuery.fromSearchText('Practitioner', '1990-01-02'),
      ExistingRecordQuery.fromSearchText('Patient', '1990-13-45'),
    ]).toEqual([
      ExistingRecordQuery.NameOrIdentifier({
        resourceType: 'Patient',
        words: ['Tyra', 'Banks'],
        identifier: Option.none(),
      }),
      ExistingRecordQuery.NameOrIdentifier({
        resourceType: 'Patient',
        words: ['tb-42'],
        identifier: Option.some('tb-42'),
      }),
      // A Practitioner has no birth date to search by
      ExistingRecordQuery.NameOrIdentifier({
        resourceType: 'Practitioner',
        words: ['1990-01-02'],
        identifier: Option.some('1990-01-02'),
      }),
      // Not a date, though typed as one
      ExistingRecordQuery.NameOrIdentifier({
        resourceType: 'Patient',
        words: ['1990-13-45'],
        identifier: Option.some('1990-13-45'),
      }),
    ])
  })

  it('asks for exactly the words typed, whatever the spacing', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z]{1,8}$/u), { minLength: 1, maxLength: 4 }),
        fc.stringMatching(/^[ \t]{1,3}$/u),
        (words, gap) => {
          expect(
            ExistingRecordQuery.wordsOf(
              ExistingRecordQuery.fromSearchText('Practitioner', words.join(gap))
            )
          ).toEqual(words)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('ExistingRecordQuery.holdsEveryWord', () => {
  it('finds each word anywhere in the text, case and accents aside, and any text holds no words', () => {
    expect([
      ExistingRecordQuery.holdsEveryWord(['tyra', 'BAN'], 'Tyra Banks'),
      ExistingRecordQuery.holdsEveryWord(['zoe'], 'Zoë Saldaña'),
      ExistingRecordQuery.holdsEveryWord(['tyra', 'ashford'], 'Tyra Banks'),
      ExistingRecordQuery.holdsEveryWord([], ''),
    ]).toEqual([true, true, false, true])
  })
})

describe('ExistingRecordQuery.queriableResourceTypeOf', () => {
  it('gives a Patient’s or a Practitioner’s type, and none for any other', () => {
    expect([
      ExistingRecordQuery.queriableResourceTypeOf(incomingRecordOf(tyraWire(), 'Tyra Banks')),
      ExistingRecordQuery.queriableResourceTypeOf(
        incomingRecordOf({ resourceType: 'Practitioner', name: [{ family: 'Brown' }] }, 'Brown')
      ),
      ExistingRecordQuery.queriableResourceTypeOf(
        incomingRecordOf(
          { resourceType: 'Observation', status: 'final', code: { text: 'Weight' } },
          'Weight'
        )
      ),
    ]).toEqual([Option.some('Patient'), Option.some('Practitioner'), Option.none()])
  })
})
