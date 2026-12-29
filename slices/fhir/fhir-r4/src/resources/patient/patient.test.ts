import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Arbitrary,
  DateTime,
  Effect,
  FastCheck as fc,
  Option,
  Schema,
  TestClock,
  TestContext,
} from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { atMostOnePopulatedSlot } from '../../data-types/base/choice-element-passthrough-fields.test-helpers.ts'
import * as FhirDate from '../../data-types/base/fhir-date.ts'
import { DateSchema, DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Address,
  AdministrativeGender,
  Attachment,
  Code,
  CodeableConcept,
  ContactPoint,
  HumanName,
  HumanNameAgreement,
  IdentifierAndReference,
  Meta,
} from '../../data-types/index.ts'
import * as PatientCommunication from './patient-communication.ts'
import * as PatientContact from './patient-contact.ts'
import * as PatientLink from './patient-link.ts'
import * as Patient from './patient.ts'

/** `effect` run on the test clock, which `Patient.demographics` reads to tell a current name. */
const runOnTestClock = <A>(effect: Effect.Effect<A>): A =>
  Effect.runSync(Effect.provide(effect, TestContext.TestContext))

const demographicsOnTestClock = (patient: typeof Patient.Schema.Type): Patient.Demographics =>
  runOnTestClock(Patient.demographics(patient))

// ---------------------------------------------------------------------------
// Decomposed wire-format proof.
//
// Round-tripping an arbitrary over the whole Patient schema walks the entire
// FHIR graph (Reference → Identifier, HumanName/Address/etc. each carrying
// Element). At default `numRuns: 100` that grew to many minutes per file.
//
// The wire-format proof is preserved by decomposing into one property per
// field: each iteration generates only that field's content (from the same
// component schema the Patient struct embeds), spreads it into a fixed
// empty-shell patient, and encodes/decodes the WHOLE patient through
// `Patient.Schema` — so the wire schema is still exercised end-to-end.
// Generation cost is O(field) per iteration instead of O(graph).
// ---------------------------------------------------------------------------

const samplePatient: typeof Patient.Schema.Type = {
  resourceType: 'Patient',
  id: 'test-id',
  meta: {
    versionId: '',
    lastUpdated: null,
    source: '',
    profile: [],
    security: [],
    tag: [],
  },
  implicitRules: new URL('http://a.aa/'),
  language: null,
  active: false,
  address: [],
  birthDate: null,
  communication: [],
  contact: [],
  deceasedBoolean: false,
  deceasedDateTime: null,
  gender: null,
  generalPractitioner: [],
  identifier: [],
  link: [],
  managingOrganization: null,
  maritalStatus: null,
  multipleBirthBoolean: false,
  multipleBirthInteger: null,
  name: [],
  photo: [],
  telecom: [],
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
}

const roundTrip = (patient: typeof Patient.Schema.Type): void => {
  const fhir = Schema.encodeSync(Patient.Schema)(patient)
  const decoded = Schema.decodeSync(Patient.Schema)(fhir)
  expect(decoded).toSchemaEqual(Patient.Schema, patient)
}

// Generates decoded values for a single Patient field from the same
// component schema the Patient struct embeds, keyed so the result can be
// spread straight over `samplePatient`.
const fieldArb = <const K extends keyof typeof Patient.Schema.Type, I>(
  field: K,
  schema: Schema.Schema<(typeof Patient.Schema.Type)[K], I, never>
): fc.Arbitrary<Pick<typeof Patient.Schema.Type, K>> =>
  Arbitrary.make(schema).map((value) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the computed single-key record is `Pick<T, K>` by construction; TS can't reduce the mapped type through the generic key.
    return { [field]: value } as unknown as Pick<typeof Patient.Schema.Type, K>
  })

describe('FhirR4Patient', () => {
  test('encode-decode round-trip with Some(meta) and empty collections', () => {
    roundTrip(samplePatient)
  })

  test('property: name field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'name',
          Schema.Array(HumanName.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: address field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'address',
          Schema.Array(Address.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: telecom field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'telecom',
          Schema.Array(ContactPoint.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: identifier field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'identifier',
          Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          )
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: generalPractitioner field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'generalPractitioner',
          Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          )
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: photo field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'photo',
          Schema.Array(Attachment.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: link field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'link',
          Schema.Array(PatientLink.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: communication field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'communication',
          Schema.Array(PatientCommunication.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          )
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: contact field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb(
          'contact',
          Schema.Array(PatientContact.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))
        ),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: managingOrganization field round-trips', () => {
    fc.assert(
      fc.property(
        fieldArb('managingOrganization', Schema.NullOr(IdentifierAndReference.ReferenceSchema)),
        (override) => roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: maritalStatus field round-trips', () => {
    fc.assert(
      fc.property(fieldArb('maritalStatus', Schema.NullOr(CodeableConcept.Schema)), (override) =>
        roundTrip({ ...samplePatient, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    const shellArb = Arbitrary.make(
      Schema.Struct({
        active: Schema.NullOr(Schema.Boolean),
        birthDate: Schema.NullOr(DateSchema),
        gender: Schema.NullOr(AdministrativeGender),
        language: Schema.NullOr(Code),
        implicitRules: Schema.NullOr(Schema.URL),
        meta: Schema.NullOr(Meta.Schema),
      })
    )
    fc.assert(
      fc.property(shellArb, (override) => roundTrip({ ...samplePatient, ...override })),
      {
        numRuns: numRunsFor({ base: 100 }),
      }
    )
  })

  test('property: deceased[x] choice field round-trips', () => {
    const deceasedArb = atMostOnePopulatedSlot({
      deceasedBoolean: Schema.NullOr(Schema.Boolean),
      deceasedDateTime: Schema.NullOr(DateTimeSchema),
    })
    fc.assert(
      fc.property(deceasedArb, (override) => roundTrip({ ...samplePatient, ...override })),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: multipleBirth[x] choice field round-trips', () => {
    const multipleBirthArb = atMostOnePopulatedSlot({
      multipleBirthBoolean: Schema.NullOr(Schema.Boolean),
      multipleBirthInteger: Schema.NullOr(Schema.Int),
    })
    fc.assert(
      fc.property(multipleBirthArb, (override) => roundTrip({ ...samplePatient, ...override })),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Patient.demographics', () => {
  const humanName = ({
    family,
    given,
  }: {
    readonly family: string | null
    readonly given: readonly string[]
  }): typeof HumanName.Schema.Type => ({
    id: null,
    extension: [],
    family,
    given,
    period: null,
    prefix: [],
    suffix: [],
    text: null,
    use: null,
  })

  const decodeBirthDate = Schema.decodeSync(DateSchema)

  const patientNamed = ({
    names,
    birthDate,
  }: {
    readonly names: readonly (typeof HumanName.Schema.Type)[]
    readonly birthDate: string | null
  }): typeof Patient.Schema.Type => ({
    ...samplePatient,
    name: names,
    birthDate: birthDate === null ? null : decodeBirthDate(birthDate),
  })

  /** One word of a name: letters whose case round-trips, an apostrophe or a hyphen. */
  const nameWordArb = fc.stringMatching(/^[A-Za-zéÉ'-]{1,8}$/)
  /** A name part of one to three words, each separated by a single space. */
  const namePartArb = fc
    .array(nameWordArb, { minLength: 1, maxLength: 3 })
    .map((words) => words.join(' '))
  const fullNameArb = fc.record({
    family: namePartArb,
    given: fc.array(namePartArb, { minLength: 1, maxLength: 3 }),
    // To the day: a year or a month alone names no one day two people share.
    birthDate: Arbitrary.make(DateSchema).filter((date) => FhirDate.precisionOf(date) === 'day'),
  })

  const whitespaceRunArb = fc.stringMatching(/^[ \t\n]{1,3}$/)
  /** `word` with each letter in either case. */
  const recasedArb = (word: string): fc.Arbitrary<string> =>
    fc
      .tuple(...word.split('').map((letter) => fc.constantFrom(letter, letter.toUpperCase())))
      .map((letters) => letters.join(''))
  /** `namePart` re-spelled in mixed case, with runs of whitespace before, between and after its words. */
  const respelledArb = (namePart: string): fc.Arbitrary<string> =>
    fc
      .tuple(
        fc.tuple(
          ...namePart
            .split(' ')
            .map((word) =>
              fc
                .tuple(whitespaceRunArb, recasedArb(word))
                .map(([whitespaceRun, recased]) => `${whitespaceRun}${recased}`)
            )
        ),
        whitespaceRunArb
      )
      .map(([words, trailingWhitespace]) => `${words.join('')}${trailingWhitespace}`)

  const patientOf = (wire: object): typeof Patient.Schema.Type =>
    Schema.decodeUnknownSync(Patient.Schema)({ resourceType: 'Patient', ...wire })

  test('should read the first name’s family and given names, normalised, and the birth date', () => {
    const demographics = demographicsOnTestClock(
      patientOf({
        name: [
          { family: '  Van  Der Berg ', given: ['Tyra', 'Lynne'] },
          { family: 'Other', given: ['X'] },
        ],
        birthDate: '1990-01-02',
      })
    )

    expect(demographics).toEqual({
      family: Option.some('van der berg'),
      given: Option.some('tyra lynne'),
      birthDate: Option.some('1990-01-02'),
    })
  })

  test('should read the name the patient goes by now, not the first in record order', async () => {
    const renamed = patientOf({
      name: [
        { use: 'maiden', family: 'Banks', given: ['Tyra'] },
        { use: 'official', family: 'Doe', given: ['Tyra'] },
      ],
      birthDate: '1990-01-02',
    })
    const endedName = patientOf({
      name: [
        { family: 'Banks', given: ['Tyra'], period: { end: '2020-06-01' } },
        { family: 'Doe', given: ['Tyra'] },
      ],
      birthDate: '1990-01-02',
    })

    const textOnlyOfficial = patientOf({
      name: [
        { use: 'usual', family: 'Smith', given: ['Jo'] },
        { use: 'official', text: 'Joanna Smith' },
      ],
      birthDate: '1990-01-02',
    })

    expect(demographicsOnTestClock(renamed).family).toEqual(Option.some('doe'))
    // A text-only name shows, but the parts are read from the name that states them.
    expect(demographicsOnTestClock(textOnlyOfficial)).toEqual({
      family: Option.some('smith'),
      given: Option.some('jo'),
      birthDate: Option.some('1990-01-02'),
    })
    // At the test clock's start the first name's period has not ended.
    expect(demographicsOnTestClock(endedName).family).toEqual(Option.some('banks'))
    const familyAfterTheEnd = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.unsafeMake('2021-01-01')))
        return (yield* Patient.demographics(endedName)).family
      }).pipe(Effect.provide(TestContext.TestContext))
    )
    expect(familyAfterTheEnd).toEqual(Option.some('doe'))
  })

  test('should read None for each part the patient does not state', () => {
    expect(demographicsOnTestClock(patientOf({ name: [{ family: 'Banks' }] }))).toEqual({
      family: Option.some('banks'),
      given: Option.none(),
      birthDate: Option.none(),
    })
    expect(demographicsOnTestClock(patientOf({ birthDate: '1990-01-02' }))).toEqual({
      family: Option.none(),
      given: Option.none(),
      birthDate: Option.some('1990-01-02'),
    })
  })

  test('should read a name in composed and decomposed Unicode as the same parts', () => {
    // Arrange
    const patientWithFamily = (family: string): typeof Patient.Schema.Type =>
      patientNamed({
        names: [humanName({ family, given: ['Tyra'] })],
        birthDate: '1990-04-02',
      })

    // Act
    const composed = demographicsOnTestClock(patientWithFamily('Jos\u00e9'))
    const decomposed = demographicsOnTestClock(patientWithFamily('Jose\u0301'))

    // Assert
    expect(decomposed).toEqual(composed)
  })

  test('property: should read the same parts whatever the case and whitespace of the name', () => {
    const fullNameWithRespellingArb = fullNameArb.chain((fullName) =>
      fc.record({
        fullName: fc.constant(fullName),
        respelledFamily: respelledArb(fullName.family),
        respelledGiven: fc.tuple(...fullName.given.map(respelledArb)),
      })
    )
    fc.assert(
      fc.property(fullNameWithRespellingArb, ({ fullName, respelledFamily, respelledGiven }) => {
        // Arrange
        const birthDate = Schema.encodeSync(DateSchema)(fullName.birthDate)
        const respelled = patientNamed({
          names: [humanName({ family: respelledFamily, given: respelledGiven })],
          birthDate,
        })

        // Act
        const demographics = demographicsOnTestClock(respelled)

        // Assert
        expect(demographics).toEqual({
          family: Option.some(fullName.family.toLowerCase()),
          given: Option.some(fullName.given.join(' ').toLowerCase()),
          birthDate: Option.some(birthDate),
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Patient.nameAgreementBetween', () => {
  test.each([
    {
      rule: 'family and every given equal agree on family and given',
      stored: patient([{ family: 'Brown', given: ['Ann', 'Marie'] }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'family equal with other givens agree on the family only',
      stored: patient([{ family: 'Brown', given: ['Beth'] }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'a family that only starts with the query family, sharing no given, agrees on nothing',
      stored: patient([{ family: 'Browning', given: ['Beth'] }], '1980-02-03'),
      agreement: Option.none(),
    },
    {
      rule: 'another family sharing a given name agree on a given only',
      stored: patient([{ family: 'Smith', given: ['Beth', 'Ann'] }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.GivenOnly()),
    },
    {
      rule: 'a text name written family first is read so',
      stored: patient([{ text: 'Brown, Ann Marie' }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'case, accents and whitespace are ignored',
      stored: patient([{ family: '  BRÖWN ', given: ['  ánn  '] }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'a doctor title leading the given names is ignored',
      stored: patient([{ given: ['Dr.', 'Ann'], family: 'Brown' }], '1980-02-03'),
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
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
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
  ])('$rule', ({ stored, agreement }) => {
    const query = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(Patient.nameAgreementBetween(query, stored)).toEqual(agreement)
  })

  test('should take a query with a family and no given name to agree on the family only', () => {
    const query = patient([{ family: 'Brown' }], '1980-02-03')
    const stored = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(Patient.nameAgreementBetween(query, stored)).toEqual(
      Option.some(HumanNameAgreement.FamilyOnly())
    )
  })

  test('should read nothing but the names: two Patients who state no birth date agree as their names do', () => {
    const query = patient([{ family: 'Brown', given: ['Ann'] }], null)
    const stored = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-04')

    expect(Patient.nameAgreementBetween(query, stored)).toEqual(
      Option.some(HumanNameAgreement.FamilyAndGiven())
    )
  })

  test('should take the most any query name agrees on', () => {
    const query = patient(
      [
        { family: 'Brown', given: ['Zoe'] },
        { family: 'Brown', given: ['Ann'] },
      ],
      '1980-02-03'
    )
    const stored = patient([{ family: 'Brown', given: ['Ann'] }], '1980-02-03')

    expect(Patient.nameAgreementBetween(query, stored)).toEqual(
      Option.some(HumanNameAgreement.FamilyAndGiven())
    )
  })
})

describe('Patient.birthDate', () => {
  test.each(['1980', '1980-05', '1980-05-17'])(
    'keeps %j at the precision it was written',
    (birthDate) => {
      expect(Schema.encodeSync(Patient.Schema)(patient([], birthDate)).birthDate).toBe(birthDate)
    }
  )

  test.each(['1980-02-30', '1980-05-17T00:00:00Z', '17/05/1980'])('refuses %j', (birthDate) => {
    expect(
      Schema.decodeUnknownOption(Patient.Schema)({ resourceType: 'Patient', birthDate })._tag
    ).toBe('None')
  })
})

describe('Patient.areBornOnDifferentDays and Patient.areBornOnSameDay', () => {
  test.each([
    {
      stated: 'two different birth dates',
      first: '1980-02-03',
      second: '1980-02-04',
      expected: { different: true, same: false },
    },
    {
      stated: 'the same birth date',
      first: '1980-02-03',
      second: '1980-02-03',
      expected: { different: false, same: true },
    },
    {
      stated: 'a birth year and a day in it',
      first: '1980',
      second: '1980-02-03',
      expected: { different: false, same: false },
    },
    {
      stated: 'a birth month and a day in another',
      first: '1980-03',
      second: '1980-02-03',
      expected: { different: true, same: false },
    },
    {
      stated: 'the same birth year alone',
      first: '1980',
      second: '1980',
      expected: { different: false, same: false },
    },
    {
      stated: 'two different birth years',
      first: '1980',
      second: '1981',
      expected: { different: true, same: false },
    },
    {
      stated: 'a birth date on one alone',
      first: '1980-02-03',
      second: null,
      expected: { different: false, same: false },
    },
    {
      stated: 'no birth date',
      first: null,
      second: null,
      expected: { different: false, same: false },
    },
  ])('reads two Patients stating $stated', ({ first, second, expected }) => {
    const [firstPatient, secondPatient] = [patient([], first), patient([], second)]

    expect({
      different: Patient.areBornOnDifferentDays(firstPatient, secondPatient),
      same: Patient.areBornOnSameDay(firstPatient, secondPatient),
    }).toEqual(expected)
  })
})

const patient = (name: readonly object[], birthDate: string | null): Patient.Type =>
  Schema.decodeUnknownSync(Patient.Schema)({
    resourceType: 'Patient',
    name,
    ...(birthDate === null ? {} : { birthDate }),
  })
