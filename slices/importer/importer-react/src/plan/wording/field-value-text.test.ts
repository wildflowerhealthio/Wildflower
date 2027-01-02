import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { storedOf, tyraWire } from '../plan.test-helpers.ts'
import * as FieldValueText from './field-value-text.ts'

const NOW = DateTime.unsafeMake('2026-11-27T12:00:00Z')

/** The text `value` of `field` is shown as. */
const shown = (field: string, value: unknown): string =>
  FieldValueText.shownValueOfWire(NOW, field, value).text

describe('FieldValueText.shownValueOfWire', () => {
  it('says each name as shown, with its use when it states one', () => {
    const names = [
      { family: 'Ashford', given: ['Tyra'], use: 'maiden' },
      { family: 'Banks', given: ['Tyra'] },
    ]

    expect(shown('name', names)).toBe('Tyra Ashford (maiden); Tyra Banks')
  })

  it('says each address as its text, else its lines, city, state, postal code and country, with its use', () => {
    const addresses = [
      { text: '1 Main St, Toronto', use: 'home' },
      { line: ['2 King St', 'Unit 4'], city: 'Ottawa', state: 'ON', postalCode: 'K1A 0A6' },
    ]

    expect(shown('address', addresses)).toBe(
      '1 Main St, Toronto (home); 2 King St, Unit 4, Ottawa, ON, K1A 0A6'
    )
  })

  it('says contact points by system, value and use, and identifiers by value', () => {
    expect([
      shown('telecom', [
        { system: 'phone', value: '416-555-0100', use: 'home' },
        { system: 'email', value: 'tyra@example.org' },
      ]),
      shown('identifier', [{ system: 'https://a.example/Patient', value: 'pat-7' }]),
    ]).toEqual(['phone 416-555-0100 (home), email tyra@example.org', 'pat-7'])
  })

  it('says the common FHIR shapes by what they say', () => {
    expect([
      shown('text', {
        status: 'generated',
        div: '<div xmlns="http://www.w3.org/1999/xhtml">…</div>',
      }),
      shown('maritalStatus', { coding: [{ code: 'M', display: 'Married' }], text: 'Married' }),
      shown('maritalStatus', { coding: [{ code: 'M', display: 'Married' }] }),
      shown('maritalStatus', { coding: [{ system: 'https://codes.example', code: 'M' }] }),
      shown('managingOrganization', { reference: 'Organization/o-1', display: 'Rexall' }),
      shown('managingOrganization', { reference: 'Organization/o-1' }),
      shown('generalPractitioner', [
        { identifier: { system: 'https://a.example', value: 'pr-9' } },
        { display: 'Dr. Brown' },
      ]),
      shown('effectivePeriod', { start: '2026-01-02', end: '2026-02-03' }),
      shown('valueQuantity', { value: 72.5, unit: 'kg' }),
      shown('valueQuantity', { value: 5, comparator: '<', unit: 'mg' }),
      shown('valueQuantity', { value: 81, code: 'mg' }),
      shown('code', {
        coding: [{ code: '29463-7' }, { code: '27113001', display: 'Body weight' }],
      }),
      shown('extension', [{ url: 'https://a.example/x' }, { url: 'https://a.example/y' }]),
      shown('extension', [{ url: 'https://a.example/x' }]),
    ]).toEqual([
      'Narrative',
      'Married',
      'Married',
      'M',
      'Rexall',
      'Organization/o-1',
      'pr-9, Dr. Brown',
      '2026-01-02 – 2026-02-03',
      '72.5 kg',
      '<5 mg',
      '81 mg',
      'Body weight',
      '2 extensions',
      '1 extension',
    ])
  })

  it('says a bare Coding by its display, else its code', () => {
    expect([
      shown('class', { code: 'AMB', display: 'ambulatory' }),
      shown('class', { code: 'AMB' }),
    ]).toEqual(['ambulatory', 'AMB'])
  })

  it('says a value that does not read as its field type as compact JSON', () => {
    expect(FieldValueText.shownValueOfWire(NOW, 'telecom', { value: 7 })).toEqual({
      text: '{"value":7}',
      whole: Option.none(),
    })
  })

  it('says a string, number or boolean of any other field as itself', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.double({ noNaN: true }), fc.boolean()), (value) => {
        expect(shown('birthDate', value)).toBe(String(value))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('says a value of no common shape as compact JSON, cut short past 80 characters with the whole kept', () => {
    // Keys that are no common shape's own.
    const arbitraryUnshaped = fc.dictionary(
      fc.string().map((key) => `k${key}`),
      fc.jsonValue(),
      { minKeys: 1 }
    )
    fc.assert(
      fc.property(arbitraryUnshaped, (value) => {
        const json = JSON.stringify(value)
        expect(FieldValueText.shownValueOfWire(NOW, 'contact', value)).toEqual(
          json.length <= 80
            ? { text: json, whole: Option.none() }
            : { text: `${json.slice(0, 79)}…`, whole: Option.some(json) }
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('FieldValueText.shownEntryOfWire', () => {
  it('says one entry of a list as the list of it reads, a name from its parts with its titles and suffixes, else its text, a scalar as itself, and an extension or a value that does not read as compact JSON', () => {
    expect(
      (
        [
          ['name', { family: 'Banks', given: ['Tyra'], use: 'official' }],
          ['name', { family: 'Banks', given: ['Tyra'], prefix: ['Dr.'], suffix: ['Jr'] }],
          [
            'name',
            { text: 'Tyra Belle Banks', family: 'Banks', given: ['Tyra', 'Belle'], prefix: ['Dr'] },
          ],
          ['name', { text: 'T. Banks' }],
          ['telecom', { system: 'phone', value: '555-0100' }],
          ['gender', 'female'],
          ['extension', { url: 'https://example.org/x', valueString: 'y' }],
          ['contained', { resourceType: 'Medication', id: 'm1' }],
        ] as const
      ).map(([field, entry]) => FieldValueText.shownEntryOfWire(NOW, field, entry))
    ).toEqual([
      { text: 'Tyra Banks (official)', whole: Option.none() },
      { text: 'Dr. Tyra Banks Jr', whole: Option.none() },
      { text: 'Dr Tyra Belle Banks', whole: Option.none() },
      { text: 'T. Banks', whole: Option.none() },
      { text: 'phone 555-0100', whole: Option.none() },
      { text: 'female', whole: Option.none() },
      { text: '{"url":"https://example.org/x","valueString":"y"}', whole: Option.none() },
      { text: '{"resourceType":"Medication","id":"m1"}', whole: Option.none() },
    ])
  })
})

describe('FieldValueText.shownValueOf', () => {
  it("says a resource's value of a field, and nothing for a field it has no value for", () => {
    const patient = storedOf({ ...tyraWire(), id: 's-1', telecom: [] })

    expect([
      FieldValueText.shownValueOf(NOW, patient, 'birthDate'),
      FieldValueText.shownValueOf(NOW, patient, 'gender'),
      FieldValueText.shownValueOf(NOW, patient, 'telecom'),
    ]).toEqual([
      Option.some({ text: '1990-01-02', whole: Option.none() }),
      Option.none(),
      Option.none(),
    ])
  })
})

describe('FieldValueText.differenceValuesOf', () => {
  it('says each side as text when they read apart', () => {
    const existing = storedOf({
      ...tyraWire({ telecom: [{ system: 'phone', value: '555-0100' }] }),
      id: 's-1',
    })
    const incoming = storedOf({
      ...tyraWire({ telecom: [{ system: 'phone', value: '555-0199' }] }),
      id: 's-2',
    })

    expect(FieldValueText.differenceValuesOf(NOW, 'telecom', existing, incoming)).toEqual({
      existing: Option.some({ text: 'phone 555-0100', whole: Option.none() }),
      incoming: Option.some({ text: 'phone 555-0199', whole: Option.none() }),
    })
  })

  it('says what the existing record states in another form of the field’s choice element, under that form’s name', () => {
    const existing = storedOf({ ...tyraWire({ deceasedBoolean: false }), id: 's-1' })
    const incoming = storedOf({ ...tyraWire({ deceasedDateTime: '2020-01-01' }), id: 's-2' })

    expect(
      Option.map(
        FieldValueText.differenceValuesOf(NOW, 'deceasedDateTime', existing, incoming).existing,
        ({ text }) => text
      )
    ).toEqual(Option.some('deceasedBoolean: false'))
  })

  it('says each side as its JSON when two different values read alike', () => {
    // The same identifier value under two systems: shown by value alone, they read alike.
    const existing = storedOf({
      ...tyraWire({ identifier: [{ system: 'https://a.example/Patient', value: 'pat-7' }] }),
      id: 's-1',
    })
    const incoming = storedOf({
      ...tyraWire({ identifier: [{ system: 'https://b.example/Patient', value: 'pat-7' }] }),
      id: 's-2',
    })

    expect(FieldValueText.readAlike(NOW, 'identifier', existing, incoming)).toBe(true)
    expect(FieldValueText.differenceValuesOf(NOW, 'identifier', existing, incoming)).toEqual({
      existing: FieldValueText.shownAsJsonOf(existing, 'identifier'),
      incoming: FieldValueText.shownAsJsonOf(incoming, 'identifier'),
    })
    expect(
      Option.map(FieldValueText.shownAsJsonOf(existing, 'identifier'), ({ text }) =>
        text.includes('https://a.example/Patient')
      )
    ).toEqual(Option.some(true))
  })
})

describe('FieldValueText.isMonospaced', () => {
  it('sets identifiers in mono, and nothing else', () => {
    expect(['identifier', 'name', 'birthDate'].map(FieldValueText.isMonospaced)).toEqual([
      true,
      false,
      false,
    ])
  })
})
