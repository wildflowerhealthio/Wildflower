import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HumanName } from '../data-types/index.ts'
import { Patient, Practitioner } from '../resources/index.ts'
import { MatchGrade } from './index.ts'

describe('MatchGrade.mayNotNeedAdditionalReview', () => {
  it.each([
    { grade: 'certain', expected: true },
    { grade: 'probable', expected: true },
    { grade: 'possible', expected: false },
    { grade: 'certainly-not', expected: false },
  ] as const)('should give $expected for $grade', ({ grade, expected }) => {
    expect(MatchGrade.mayNotNeedAdditionalReview(grade)).toBe(expected)
  })
})

describe('MatchGrade.patientGradeOf', () => {
  it.each([
    {
      rule: 'family, every given and birth date equal is probable',
      stored: patient([{ family: 'Brown', given: ['Ann', 'Marie'] }], '1980-02-03'),
      grade: Option.some('probable'),
    },
    {
      rule: 'family and birth date equal with other givens is possible',
      stored: patient([{ family: 'Brown', given: ['Beth'] }], '1980-02-03'),
      grade: Option.some('possible'),
    },
    {
      rule: 'a family that only starts with the query family, sharing no given, is no match',
      stored: patient([{ family: 'Browning', given: ['Beth'] }], '1980-02-03'),
      grade: Option.none(),
    },
    {
      rule: 'another family sharing a given name and the birth date is possible',
      stored: patient([{ family: 'Smith', given: ['Beth', 'Ann'] }], '1980-02-03'),
      grade: Option.some('possible'),
    },
    {
      rule: 'a text name written family first is read so',
      stored: patient([{ text: 'Brown, Ann Marie' }], '1980-02-03'),
      grade: Option.some('probable'),
    },
    {
      rule: 'another birth date is no match',
      stored: patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-04'),
      grade: Option.none(),
    },
    {
      rule: 'the same name and no stored birth date is possible, never probable',
      stored: patient([{ family: 'Brown', given: ['Ann'] }], null),
      grade: Option.some('possible'),
    },
    {
      rule: 'another given name and no stored birth date is no match',
      stored: patient([{ family: 'Brown', given: ['Beth'] }], null),
      grade: Option.none(),
    },
    {
      rule: 'another family name and no stored birth date is no match',
      stored: patient([{ family: 'Smith', given: ['Ann'] }], null),
      grade: Option.none(),
    },
    {
      rule: 'no given name and no stored birth date is no match',
      stored: patient([{ family: 'Brown' }], null),
      grade: Option.none(),
    },
    {
      rule: 'case, accents and whitespace are ignored',
      stored: patient([{ family: '  BRÖWN ', given: ['  ánn  '] }], '1980-02-03'),
      grade: Option.some('probable'),
    },
    {
      rule: 'a doctor title leading the given names is ignored',
      stored: patient([{ given: ['Dr.', 'Ann'], family: 'Brown' }], '1980-02-03'),
      grade: Option.some('probable'),
    },
    {
      rule: 'any stored name may match',
      stored: patient(
        [
          { family: 'Smith', given: ['Ann'] },
          { family: 'Brown', given: ['Ann'] },
        ],
        '1980-02-03'
      ),
      grade: Option.some('probable'),
    },
  ])('$rule', ({ stored, grade }) => {
    const query = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(MatchGrade.patientGradeOf(query, stored)).toEqual(grade)
  })

  it('should grade a query with a family and no given name possible, not probable', () => {
    const query = patient([{ family: 'Brown' }], '1980-02-03')
    const stored = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(MatchGrade.patientGradeOf(query, stored)).toEqual(Option.some('possible'))
  })

  it('should grade the same name possible when neither states a birth date', () => {
    const query = patient([{ family: 'Brown', given: ['Ann'] }], null)
    const stored = patient([{ family: 'Brown', given: ['Ann', 'Marie'] }], null)

    expect(MatchGrade.patientGradeOf(query, stored)).toEqual(Option.some('possible'))
  })

  it('should grade the same whichever of the two is stored', () => {
    fc.assert(
      fc.property(patientArb, patientArb, (first, second) => {
        expect(MatchGrade.patientGradeOf(first, second)).toEqual(
          MatchGrade.patientGradeOf(second, first)
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('should take the best grade any query name takes', () => {
    const query = patient(
      [
        { family: 'Brown', given: ['Zoe'] },
        { family: 'Brown', given: ['Ann'] },
      ],
      '1980-02-03'
    )
    const stored = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(MatchGrade.patientGradeOf(query, stored)).toEqual(Option.some('probable'))
  })
})

describe('MatchGrade.practitionerGradeOf', () => {
  it.each([
    {
      rule: 'family and every given equal is probable',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Jonathan', 'Q'] }],
      grade: Option.some('probable'),
    },
    {
      rule: 'family equal and first initials agreeing is possible',
      query: [{ text: 'DR J BROWN' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      grade: Option.some('possible'),
    },
    {
      rule: 'first initials agree the other way round too',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ text: 'DR J BROWN' }],
      grade: Option.some('possible'),
    },
    {
      rule: 'family equal with first initials differing is no match',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Mary'] }],
      grade: Option.none(),
    },
    {
      rule: 'another family is no match',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Browne', given: ['Jonathan'] }],
      grade: Option.none(),
    },
    {
      rule: 'a "Doctor" title leading the text is ignored',
      query: [{ text: 'Doctor  Jonathan   Brown' }],
      stored: [{ family: 'BROWN', given: ['jonathan'] }],
      grade: Option.some('probable'),
    },
    {
      rule: 'a family with no given name ("Dr. Brown") is possible, not probable',
      query: [{ text: 'Dr. Brown' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      grade: Option.some('possible'),
    },
    {
      rule: 'a stored family with no given name is possible too',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ text: 'Dr. Brown' }],
      grade: Option.some('possible'),
    },
    {
      rule: 'a query with more given names than the stored name is probable',
      query: [{ family: 'Brown', given: ['Jonathan', 'Q'] }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      grade: Option.some('probable'),
    },
    {
      rule: 'a text name written family first, a title leading its given names, is read so',
      query: [{ text: 'Brown, Dr. Jonathan' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      grade: Option.some('probable'),
    },
    {
      rule: 'another family is no match, even sharing a given name',
      query: [{ family: 'Smith', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      grade: Option.none(),
    },
    {
      rule: 'a text name with a title after its family ("OSEI DR. KWAME") is read family first',
      query: [{ text: 'OSEI DR. KWAME' }],
      stored: [{ family: 'Osei', given: ['Kwame'] }],
      grade: Option.some('probable'),
    },
    {
      rule: 'a "Dr" title leading the family is ignored, as is one in prefix',
      query: [{ family: 'Dr Brown', given: ['Jonathan'] }],
      stored: [{ prefix: ['Dr.'], family: 'Brown', given: ['Jonathan'] }],
      grade: Option.some('probable'),
    },
  ])('$rule', ({ query, stored, grade }) => {
    expect(MatchGrade.practitionerGradeOf(practitioner(query), practitioner(stored))).toEqual(grade)
  })

  it('should grade the same whichever of the two is stored', () => {
    fc.assert(
      fc.property(practitionerArb, practitionerArb, (first, second) => {
        expect(MatchGrade.practitionerGradeOf(first, second)).toEqual(
          MatchGrade.practitionerGradeOf(second, first)
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('should grade a text name against the parts it reads as probable, or possible with no given name', () => {
    fc.assert(
      fc.property(textNameArb, (text) => {
        // Arrange
        const parts = HumanName.partsOfText(text)
        const query = practitioner([{ text }])
        const stored = practitioner(Option.toArray(parts))

        // Act
        const grade = MatchGrade.practitionerGradeOf(query, stored)

        // Assert
        expect(grade).toEqual(
          Option.map(parts, ({ given }) => (given.length > 0 ? 'probable' : 'possible'))
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('MatchGrade.namesAgree', () => {
  const TYRA = [{ family: 'Ashford', given: ['Tyra'] }]
  const DR_BHATT = [{ family: 'Bhatt', given: ['Sunita'] }]

  it.each([
    {
      two: 'patients of one name',
      first: patient(TYRA, null),
      second: patient(TYRA, null),
      expected: true,
    },
    {
      two: 'patients, one stating a middle name too',
      first: patient(TYRA, null),
      second: patient([{ family: 'ASHFORD', given: ['TYRA', 'ANN'] }], null),
      expected: true,
    },
    {
      two: 'patients, one of whose names is the other’s',
      first: patient(TYRA, null),
      second: patient([{ family: 'Banks', given: ['Tyra'] }, ...TYRA], null),
      expected: true,
    },
    {
      two: 'patients of one surname, neither stating a given name',
      first: patient([{ family: 'Ashford' }], null),
      second: patient([{ family: 'Ashford' }], null),
      expected: true,
    },
    {
      two: 'patients of one surname and two given names',
      first: patient(TYRA, null),
      second: patient([{ family: 'Ashford', given: ['Zoe'] }], null),
      expected: false,
    },
    {
      two: 'patients, one named by an initial',
      first: patient(TYRA, null),
      second: patient([{ family: 'Ashford', given: ['T'] }], null),
      expected: false,
    },
    {
      two: 'patients, one with no name',
      first: patient(TYRA, null),
      second: patient([], null),
      expected: false,
    },
    {
      two: 'doctors, one named by an initial',
      first: practitioner(DR_BHATT),
      second: practitioner([{ family: 'BHATT', given: ['S'] }]),
      expected: true,
    },
    {
      two: 'doctors, one named by surname alone',
      first: practitioner(DR_BHATT),
      second: practitioner([{ family: 'Bhatt' }]),
      expected: true,
    },
    {
      two: 'doctors of two surnames',
      first: practitioner(DR_BHATT),
      second: practitioner([{ family: 'Osei', given: ['Sunita'] }]),
      expected: false,
    },
    {
      two: 'a patient and a doctor of one name',
      first: patient(TYRA, null),
      second: practitioner(TYRA),
      expected: false,
    },
  ])('should give $expected for $two, either way round', ({ first, second, expected }) => {
    expect([MatchGrade.namesAgree(first, second), MatchGrade.namesAgree(second, first)]).toEqual([
      expected,
      expected,
    ])
  })
})

describe('MatchGrade.areBornOnDifferentDays', () => {
  it.each([
    { first: '1980-02-03', second: '1980-02-04', expected: true },
    { first: '1980-02-03', second: '1980-02-03', expected: false },
    { first: '1980-02-03', second: null, expected: false },
    { first: null, second: null, expected: false },
  ])('should give $expected for $first and $second', ({ first, second, expected }) => {
    expect(MatchGrade.areBornOnDifferentDays(patient([], first), patient([], second))).toBe(
      expected
    )
  })

  it('should be false for a record that is no Patient', () => {
    expect(MatchGrade.areBornOnDifferentDays(patient([], '1980-02-03'), practitioner([]))).toBe(
      false
    )
  })
})

describe('MatchGrade.comparableNamesOf', () => {
  it('should read a text-only name as given names then a family, and drop a name with no family', () => {
    const { name } = practitioner([{ text: ' Dr. Ann  Marie Brown ' }, { given: ['Solo'] }, {}])

    expect(MatchGrade.comparableNamesOf(name)).toEqual([
      { family: 'brown', given: ['ann', 'marie'] },
    ])
  })

  it.each([
    {
      form: 'one comma: family first',
      text: 'Schmitt, John Jacob',
      name: { family: 'schmitt', given: ['john', 'jacob'] },
    },
    {
      form: 'one comma, a title leading the given names: family first, the title dropped',
      text: 'Schmitt, Dr. John',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma before a credential: the credential dropped, given names then family',
      text: 'John Schmitt, MD',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma before a dotted credential: the credential dropped',
      text: 'Schmitt, M.D.',
      name: { family: 'schmitt', given: [] },
    },
    {
      form: 'two commas, the last before a credential: the credential dropped, family first',
      text: 'Schmitt, John, RPh',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'two commas, the last before a generational suffix: the suffix dropped, family first',
      text: 'Schmitt, John, Jr',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'one comma and a generational suffix trailing the given names: the suffix dropped, family first',
      text: 'Schmitt, John Jr.',
      name: { family: 'schmitt', given: ['john'] },
    },
    {
      form: 'a trailing comma: the empty part dropped, given names then family',
      text: 'John Smith,',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'one comma before a given name that is also a credential elsewhere: family first',
      text: 'Nguyen, Do',
      name: { family: 'nguyen', given: ['do'] },
    },
    {
      form: 'two credentials after commas: both dropped, given names then family',
      text: 'John Smith, MD, PhD',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'no comma and a trailing generational suffix: the suffix dropped',
      text: 'John Smith Jr',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'a title after the first word: family before it, given names after it',
      text: 'ROY DR. ANNE',
      name: { family: 'roy', given: ['anne'] },
    },
    {
      form: 'a title ending the text: dropped, given names then family',
      text: 'John Smith Dr',
      name: { family: 'smith', given: ['john'] },
    },
    {
      form: 'a credential ending the text without a comma: dropped',
      text: 'DR J BROWN MD',
      name: { family: 'brown', given: ['j'] },
    },
    {
      form: 'three commas: given names then family, the commas read as spaces',
      text: 'Schmitt, John, Jacob, MD',
      name: { family: 'jacob', given: ['schmitt', 'john'] },
    },
  ])('should read a text-only name with $form', ({ text, name }) => {
    const { name: names } = practitioner([{ text }])

    expect(MatchGrade.comparableNamesOf(names)).toEqual([name])
  })
})

// Helpers

const patient = (name: readonly object[], birthDate: string | null): Patient.Type =>
  Schema.decodeUnknownSync(Patient.Schema)({
    resourceType: 'Patient',
    name,
    ...(birthDate === null ? {} : { birthDate }),
  })

const practitioner = (name: readonly object[]): Practitioner.Type =>
  Schema.decodeUnknownSync(Practitioner.Schema)({ resourceType: 'Practitioner', name })

/** A name written as text from words, titles, credentials, suffixes and commas, cased any way. */
const textNameArb = fc
  .array(
    fc.oneof(
      fc.stringMatching(/^[A-Za-zÀ-ÿ]{1,8}$/u),
      fc.constantFrom('Dr.', 'DR', 'doctor', 'MD', 'Jr', 'III', ',')
    ),
    { maxLength: 6 }
  )
  .map((words) => words.join(' '))

/** A structured name from few parts, so two of them often share some. */
const structuredNameArb = fc.record({
  family: fc.constantFrom('Brown', 'Smith'),
  given: fc.subarray(['Ann', 'A', 'Marie']),
})

const patientArb = fc
  .tuple(
    fc.array(structuredNameArb, { maxLength: 2 }),
    fc.constantFrom('1980-02-03', '1990-05-06', null)
  )
  .map(([name, birthDate]) => patient(name, birthDate))

const practitionerArb = fc.array(structuredNameArb, { maxLength: 2 }).map(practitioner)
