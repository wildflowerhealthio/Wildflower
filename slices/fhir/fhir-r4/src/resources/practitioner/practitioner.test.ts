import {
  AnnotateArrayWithArbitrary,
  TimelessDateFromString,
} from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { Code } from '../../data-types/base/code.ts'
import {
  Address,
  AdministrativeGender,
  Attachment,
  CodeableConcept,
  ContactPoint,
  HumanName,
  HumanNameAgreement,
  IdentifierAndReference,
  Meta,
} from '../../data-types/index.ts'
import * as PractitionerQualification from './practitioner-qualification.ts'
import * as Practitioner from './practitioner.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts for the rationale):
// one property per field over a fixed shell, each encoding/decoding the WHOLE
// Practitioner through `Practitioner.Schema`.
// ---------------------------------------------------------------------------

const samplePractitioner: typeof Practitioner.Schema.Type = {
  resourceType: 'Practitioner',
  id: 'practitioner-id',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  active: null,
  name: [],
  telecom: [],
  address: [],
  gender: null,
  birthDate: null,
  photo: [],
  qualification: [],
  communication: [],
}

const roundTrip = (practitioner: typeof Practitioner.Schema.Type): void => {
  const fhir = Schema.encodeSync(Practitioner.Schema)(practitioner)
  const decoded = Schema.decodeSync(Practitioner.Schema)(fhir)
  expect(decoded).toSchemaEqual(Practitioner.Schema, practitioner)
}

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

describe('FhirR4Practitioner', () => {
  test('encode-decode round-trip with shell practitioner', () => {
    roundTrip(samplePractitioner)
  })

  test('decodes the minimal wire form — only resourceType is required', () => {
    expect(
      Schema.decodeUnknownSync(Practitioner.Schema)({ resourceType: 'Practitioner' })
    ).toSchemaEqual(Practitioner.Schema, { ...samplePractitioner, id: null })
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...samplePractitioner, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: demographic fields round-trip (name[] / telecom[] / address[] / photo[])', () => {
    fc.assert(
      fc.property(
        overrideArb({
          name: Schema.Array(HumanName.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          telecom: Schema.Array(ContactPoint.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          address: Schema.Array(Address.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
          photo: Schema.Array(Attachment.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 })),
        }),
        (override) => roundTrip({ ...samplePractitioner, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: qualification backbone array round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          qualification: Schema.Array(PractitionerQualification.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...samplePractitioner, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: communication[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          communication: Schema.Array(CodeableConcept.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...samplePractitioner, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          active: Schema.NullOr(Schema.Boolean),
          gender: Schema.NullOr(AdministrativeGender),
          birthDate: Schema.NullOr(TimelessDateFromString),
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...samplePractitioner, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

/** A source's practitioner-name system, as a source spells one. */
const NAME_SYSTEM = 'https://source.example/fhir/identifier/practitioner-name'

describe('Practitioner.nameIdentifier', () => {
  const decodeIdentifier = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)

  test("names a provider by their printed name under the source's name system", () => {
    expect(
      Option.getOrThrow(Practitioner.nameIdentifier(NAME_SYSTEM, 'Dr. A Prescriber'))
    ).toSchemaEqual(
      IdentifierAndReference.IdentifierSchema,
      decodeIdentifier({ system: NAME_SYSTEM, value: 'Dr. A Prescriber' })
    )
  })

  test('trims the name and collapses each run of whitespace inside it to one space', () => {
    expect(
      Option.getOrThrow(Practitioner.nameIdentifier(NAME_SYSTEM, ' \tDr.  A\n Prescriber  ')).value
    ).toBe('Dr. A Prescriber')
  })

  test('is None for a blank name, which identifies nobody', () => {
    expect(Option.isNone(Practitioner.nameIdentifier(NAME_SYSTEM, ' \t '))).toBe(true)
  })

  const whitespaceArbitrary = fc.constantFrom(' ', '  ', '\t', '\n ')

  test('property: one name spelled with different spacing is one identifier', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^\S+$/), { minLength: 1, maxLength: 4 }),
        fc.tuple(whitespaceArbitrary, whitespaceArbitrary, whitespaceArbitrary),
        (words, [before, between, after]) => {
          const spaced = `${before}${words.join(between)}${after}`
          expect(Option.getOrThrow(Practitioner.nameIdentifier(NAME_SYSTEM, spaced))).toSchemaEqual(
            IdentifierAndReference.IdentifierSchema,
            Option.getOrThrow(Practitioner.nameIdentifier(NAME_SYSTEM, words.join(' ')))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('Practitioner.isNameIdentifier', () => {
  test('tells a printed name under a practitioner-name system from an id a source keeps a provider under', () => {
    const decodeQualified = (
      system: string,
      value: string
    ): IdentifierAndReference.QualifiedIdentifierType => {
      const identifier = Schema.decodeUnknownSync(IdentifierAndReference.IdentifierSchema)({
        system,
        value,
      })
      if (!IdentifierAndReference.isQualifiedIdentifier(identifier)) throw new Error('unqualified')
      return identifier
    }
    expect([
      Practitioner.isNameIdentifier(decodeQualified(NAME_SYSTEM, 'Dr. A Prescriber')),
      Practitioner.isNameIdentifier(decodeQualified('https://pharmacy.example/prescriber', 'dr-9')),
    ]).toEqual([true, false])
  })
})

describe('Practitioner.tryReferenceFromName', () => {
  test('names the provider by type and name identifier, and shows the name as keyed', () => {
    const reference = Option.getOrThrow(
      Practitioner.tryReferenceFromName(NAME_SYSTEM, ' Dr.  A Prescriber')
    )
    expect([reference.type, reference.reference, reference.display]).toEqual([
      'Practitioner',
      null,
      'Dr. A Prescriber',
    ])
    expect(reference.identifier).toStrictEqual(
      Option.getOrThrow(Practitioner.nameIdentifier(NAME_SYSTEM, 'Dr. A Prescriber'))
    )
  })

  test('is None for a blank name', () => {
    expect(Option.isNone(Practitioner.tryReferenceFromName(NAME_SYSTEM, '  '))).toBe(true)
  })
})

describe('Practitioner.tryReferenceWireFromName', () => {
  test('is the wire tryReferenceFromName encodes to', () => {
    expect(
      Option.getOrThrow(Practitioner.tryReferenceWireFromName(NAME_SYSTEM, 'Jane  Smith'))
    ).toEqual({
      extension: [],
      type: 'Practitioner',
      display: 'Jane Smith',
      identifier: { extension: [], system: NAME_SYSTEM, value: 'Jane Smith' },
    })
  })

  test('property: decodes back to tryReferenceFromName', () => {
    const decodeReference = Schema.decodeSync(IdentifierAndReference.ReferenceSchema)
    fc.assert(
      fc.property(fc.string(), (name) => {
        expect(
          Option.map(Practitioner.tryReferenceWireFromName(NAME_SYSTEM, name), decodeReference)
        ).toEqual(Practitioner.tryReferenceFromName(NAME_SYSTEM, name))
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('is None for a blank name', () => {
    expect(Option.isNone(Practitioner.tryReferenceWireFromName(NAME_SYSTEM, '   '))).toBe(true)
  })
})

describe('Practitioner.nameAgreementBetween', () => {
  test.each([
    {
      rule: 'family and every given equal agree on family and given',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Jonathan', 'Q'] }],
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'family equal and an initial for the given name agree on the family only',
      query: [{ text: 'DR J BROWN' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'family equal with other given names agrees on the family only: a last name is worth offering',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Mary'] }],
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'a family name that is a word of the other, which holds initials too, agrees on the family only',
      query: [{ family: 'CHAN', given: ['ALEX', 'MIN', 'HO'], text: 'ALEX MIN HO CHAN' }],
      stored: [
        { family: 'M.H. CHAN', given: ['ALEX'], prefix: ['DR.'], text: 'M.H. CHAN DR. ALEX' },
      ],
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'and the other way round',
      query: [
        { family: 'M.H. CHAN', given: ['ALEX'], prefix: ['DR.'], text: 'M.H. CHAN DR. ALEX' },
      ],
      stored: [{ family: 'CHAN', given: ['ALEX', 'MIN', 'HO'], text: 'ALEX MIN HO CHAN' }],
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'family names sharing only an initial agree on nothing',
      query: [{ family: 'M.H. CHAN', given: ['ALEX'] }],
      stored: [{ family: 'M.H. WONG', given: ['ALEX'] }],
      agreement: Option.none(),
    },
    {
      rule: 'another family agrees on nothing',
      query: [{ family: 'Brown', given: ['Jonathan'] }],
      stored: [{ family: 'Browne', given: ['Jonathan'] }],
      agreement: Option.none(),
    },
    {
      rule: 'a "Doctor" title leading the text is ignored',
      query: [{ text: 'Doctor  Jonathan   Brown' }],
      stored: [{ family: 'BROWN', given: ['jonathan'] }],
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'a family with no given name ("Dr. Brown") agrees on the family only',
      query: [{ text: 'Dr. Brown' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      agreement: Option.some(HumanNameAgreement.FamilyOnly()),
    },
    {
      rule: 'a text name written family first, a title leading its given names, is read so',
      query: [{ text: 'Brown, Dr. Jonathan' }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'another family agrees on nothing, even sharing a given name',
      query: [{ family: 'Smith', given: ['Jonathan'] }],
      stored: [{ family: 'Brown', given: ['Jonathan'] }],
      agreement: Option.none(),
    },
    {
      rule: 'a text name with a title after its family ("OSEI DR. KWAME") is read family first',
      query: [{ text: 'OSEI DR. KWAME' }],
      stored: [{ family: 'Osei', given: ['Kwame'] }],
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
    {
      rule: 'a "Dr" title leading the family is ignored, as is one in prefix',
      query: [{ family: 'Dr Brown', given: ['Jonathan'] }],
      stored: [{ prefix: ['Dr.'], family: 'Brown', given: ['Jonathan'] }],
      agreement: Option.some(HumanNameAgreement.FamilyAndGiven()),
    },
  ])('$rule', ({ query, stored, agreement }) => {
    expect(Practitioner.nameAgreementBetween(practitioner(query), practitioner(stored))).toEqual(
      agreement
    )
  })

  test('should take a text name to agree with the parts it reads on family and given, or on the family only with no given name', () => {
    fc.assert(
      fc.property(textNameArb, (text) => {
        // Arrange
        const parts = HumanName.partsOfText(text)
        const query = practitioner([{ text }])
        const stored = practitioner(Option.toArray(parts))

        // Act
        const agreement = Practitioner.nameAgreementBetween(query, stored)

        // Assert
        expect(agreement).toEqual(
          Option.map(parts, ({ given }) =>
            given.length > 0 ? HumanNameAgreement.FamilyAndGiven() : HumanNameAgreement.FamilyOnly()
          )
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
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
