import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ImportPlan, RecordKeyed } from '../domain/index.ts'
import { fromClinic, fromLab, fromPharmacy } from '../testing/combined-records.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import { CombineRefusal } from './combine-incoming-records.ts'
import {
  synthesisDecodedBy,
  synthesizedCombinationOf,
  synthesizedResourceOf,
} from './synthesize-combined-resource.ts'

const keyOf = RecordKeyed.keyOf

/** A Patient of the wire `fields`. */
const patient = (fields: object): FhirResource =>
  Schema.decodeUnknownSync(FhirResourceSchema)({ resourceType: 'Patient', ...fields })

/** `json` without the fields, at any depth, that hold nothing: null or an empty list. */
const withoutEmpty = (json: unknown): unknown => {
  if (Array.isArray(json)) return json.map(withoutEmpty)
  if (typeof json !== 'object' || json === null) return json
  return Object.fromEntries(
    Object.entries(json)
      .filter(([, value]) => value !== null && !(Array.isArray(value) && value.length === 0))
      .map(([field, value]) => [field, withoutEmpty(value)])
  )
}

/** `resource` as it is written, with the fields it has no value for left out. */
const written = (resource: FhirResource): unknown =>
  withoutEmpty(JSON.parse(JSON.stringify(Schema.encodeSync(FhirResourceSchema)(resource))))

const HOME = { system: 'phone', value: '555-0100', use: 'home' }
const WORK = { system: 'phone', value: '555-0199', use: 'work' }

describe('synthesizedResourceOf', () => {
  it('should take from each other record, in order, every field the result lacks, the earlier value standing where two disagree', () => {
    const synthesized = synthesizedResourceOf(patient({ birthDate: '1990-01-02' }), [
      patient({ birthDate: '1991-03-04', gender: 'female' }),
      patient({ gender: 'male', maritalStatus: { text: 'Married' } }),
    ])

    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      birthDate: '1990-01-02',
      gender: 'female',
      maritalStatus: { text: 'Married' },
    })
  })

  it('should append to a list each entry the result does not hold already, by structure and once', () => {
    const synthesized = synthesizedResourceOf(patient({ telecom: [HOME] }), [
      // The same entry with its keys in another order, then a new one twice
      patient({ telecom: [{ use: 'home', value: '555-0100', system: 'phone' }, WORK, WORK] }),
      patient({ telecom: [WORK], name: [{ family: 'Banks' }] }),
    ])

    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      telecom: [HOME, WORK],
      name: [{ family: 'Banks' }],
    })
  })

  it('should never take the type, id, meta, identifiers or narrative of another record', () => {
    const startsFrom = patient({ identifier: [{ system: 'urn:a', value: 'a-1' }] })

    const synthesized = synthesizedResourceOf(startsFrom, [
      patient({
        id: 'other',
        meta: { source: 'urn:other' },
        identifier: [{ system: 'urn:b', value: 'b-2' }],
        text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml">B</div>' },
        gender: 'female',
      }),
      Schema.decodeUnknownSync(FhirResourceSchema)({
        resourceType: 'Practitioner',
        birthDate: '1950-01-01',
      }),
    ])

    expect(written(synthesized)).toEqual(
      written(patient({ identifier: [{ system: 'urn:a', value: 'a-1' }], gender: 'female' }))
    )
  })
})

describe('synthesizedResourceOf, fields that mean something in one record only', () => {
  it('should never take the contained resources, modifier extensions or links of another record', () => {
    const startsFrom = patient({
      contained: [{ resourceType: 'Organization', id: 'o1', name: 'Ours' }],
      managingOrganization: { reference: '#o1' },
    })

    const synthesized = synthesizedResourceOf(startsFrom, [
      patient({
        contained: [{ resourceType: 'Organization', id: 'o1', name: 'Theirs' }],
        modifierExtension: [{ url: 'urn:modifier', valueBoolean: true }],
        link: [{ other: { reference: 'Patient/other' }, type: 'seealso' }],
        gender: 'female',
      }),
    ])

    expect(written(synthesized)).toEqual({ ...Object(written(startsFrom)), gender: 'female' })
  })

  it('should take none of them into a record that has none either', () => {
    const synthesized = synthesizedResourceOf(patient({}), [
      patient({
        contained: [{ resourceType: 'Organization', id: 'o1', name: 'Theirs' }],
        modifierExtension: [{ url: 'urn:modifier', valueBoolean: true }],
        link: [{ other: { reference: 'Patient/other' }, type: 'seealso' }],
      }),
    ])

    expect(written(synthesized)).toEqual({ resourceType: 'Patient' })
  })

  it('should take an extension only when the result holds none of its url, the earlier standing', () => {
    const synthesized = synthesizedResourceOf(
      patient({ extension: [{ url: 'urn:eyes', valueString: 'brown' }] }),
      [
        patient({
          extension: [
            { url: 'urn:eyes', valueString: 'green' },
            { url: 'urn:hair', valueString: 'black' },
            { url: 'urn:hair', valueString: 'grey' },
          ],
        }),
        patient({ extension: [{ url: 'urn:hair', valueString: 'red' }] }),
      ]
    )

    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      extension: [
        { url: 'urn:eyes', valueString: 'brown' },
        { url: 'urn:hair', valueString: 'black' },
      ],
    })
  })
})

describe('synthesizedResourceOf, an element stated as one of several types', () => {
  it('should take no variant of a choice element the result states in another variant', () => {
    const synthesized = synthesizedResourceOf(
      patient({ deceasedBoolean: true, multipleBirthInteger: 2 }),
      [patient({ deceasedDateTime: '2020-01-02T03:04:05.000Z', multipleBirthBoolean: true })]
    )

    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      deceasedBoolean: true,
      multipleBirthInteger: 2,
    })
  })

  it('should take the first variant stated when the result states none, and none after it', () => {
    const synthesized = synthesizedResourceOf(patient({}), [
      patient({ deceasedDateTime: '2020-01-02T03:04:05.000Z' }),
      patient({ deceasedBoolean: true }),
    ])

    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      deceasedDateTime: '2020-01-02T03:04:05.000Z',
    })
  })

  it('should know the choice elements of other types than Patient', () => {
    const observation = (fields: object): FhirResource =>
      Schema.decodeUnknownSync(FhirResourceSchema)({
        resourceType: 'Observation',
        status: 'final',
        code: { text: 'Weight' },
        ...fields,
      })

    const synthesized = synthesizedResourceOf(observation({ valueString: 'heavy' }), [
      observation({
        valueQuantity: { value: 70, unit: 'kg' },
        effectiveDateTime: '2020-01-02T00:00:00.000Z',
      }),
    ])

    expect(written(synthesized)).toMatchObject({
      valueString: 'heavy',
      effectiveDateTime: '2020-01-02T00:00:00.000Z',
    })
    expect(written(synthesized)).not.toHaveProperty('valueQuantity')
  })
})

describe('synthesisDecodedBy', () => {
  it('should give none, and throw nothing, when what the records make together does not decode', () => {
    const synthesisNeverDecoded = synthesisDecodedBy(() => Option.none())

    expect(
      synthesisNeverDecoded(patient({ gender: 'female' }), [patient({ birthDate: '1990-01-02' })])
    ).toEqual(Option.none())
  })
})

describe('synthesizedCombinationOf', () => {
  it('should say the records are combined when what they make is a resource', () => {
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(planOf([fromLab, fromPharmacy]), {
        terminal: keyOf(fromLab),
        otherConstituents: [keyOf(fromPharmacy)],
      })
    )

    expect(combination.isCombined).toBe(true)
  })

  it('should start from the edit the terminal record has, and say what it writes without one', () => {
    // Arrange — the lab's Tyra edited to give her a gender
    const edit = Schema.decodeUnknownSync(FhirResourceSchema)({
      ...Schema.encodeSync(FhirResourceSchema)(fromLab.resource),
      gender: 'other',
    })
    const plan = ImportPlan.setEdit(
      planOf([fromLab, fromPharmacy, fromClinic]),
      keyOf(fromLab),
      Option.some(edit)
    )

    // Act
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(plan, {
        terminal: keyOf(fromLab),
        otherConstituents: [keyOf(fromPharmacy), keyOf(fromClinic)],
      })
    )

    // Assert — the edit's gender stands, with what the clinic's Tyra adds; without an edit she has none
    expect({
      synthesized: written(combination.synthesized),
      withoutEdit: written(combination.withoutEdit),
    }).toEqual({
      synthesized: written(
        synthesizedResourceOf(edit, [fromPharmacy.resource, fromClinic.resource])
      ),
      withoutEdit: written(fromLab.resource),
    })
    expect(written(combination.synthesized)).toMatchObject({ gender: 'other' })
  })

  it('should refuse as the combination does, naming the record', () => {
    const plan = planOf([fromLab, fromPharmacy])

    expect(
      synthesizedCombinationOf(plan, {
        terminal: keyOf(fromLab),
        otherConstituents: [keyOf(fromClinic)],
      })
    ).toEqual(Either.left(CombineRefusal.UndefinedForConstituents({ record: keyOf(fromClinic) })))
  })
})
