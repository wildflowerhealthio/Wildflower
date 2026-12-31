import { hasValue } from '@wildflowerhealthio/fhir-r4/clients'
import {
  type FhirResource,
  FhirResourceSchema,
  identifiersOf,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FileSetRecord,
  ImportPlan,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'
import {
  entryIn,
  fromClinic,
  fromLab,
  fromPharmacy,
  patientsWrittenBy,
  storedTyra,
} from '../testing/combined-records.test-helpers.ts'
import {
  detached,
  fileSetRecordOf,
  fuzzyMatches,
  OTHER_SOURCE,
  serverHolding,
  SOURCE,
  tyraWire,
} from '../testing/import-plan.test-helpers.ts'
import { planOf } from '../testing/resolve-plan.test-helpers.ts'
import {
  combineIncomingRecords,
  CombineRefusal,
  type RecordsToCombine,
} from './combine-incoming-records.ts'
import {
  editOfTerminalFrom,
  SetAsideReason,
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
      .filter(([, value]) => hasValue(value))
      .map(([field, value]) => [field, withoutEmpty(value)])
  )
}

/** `resource` as it is written, with the fields it has no value for left out. */
const written = (resource: FhirResource): unknown =>
  withoutEmpty(JSON.parse(JSON.stringify(Schema.encodeSync(FhirResourceSchema)(resource))))

/** A Practitioner of the wire `fields`. */
const practitioner = (fields: object): FhirResource =>
  Schema.decodeUnknownSync(FhirResourceSchema)({ resourceType: 'Practitioner', ...fields })

/** `resource` with the wire `identifier` in place of its own. */
const withIdentifier = (resource: FhirResource, identifier: readonly object[]): FhirResource =>
  Schema.decodeUnknownSync(FhirResourceSchema)({
    ...Schema.encodeSync(FhirResourceSchema)(resource),
    identifier,
  })

/** The names `resource` states, as written. */
const writtenNamesOf = (resource: FhirResource): unknown =>
  Schema.decodeUnknownSync(Schema.Struct({ name: Schema.Unknown }))(written(resource)).name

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

    // Assert — the edit's gender stands, with what the clinic's Tyra adds and every identifier; without an edit she has none
    expect({
      synthesized: written(combination.synthesized),
      withoutEdit: written(combination.withoutEdit),
    }).toEqual({
      synthesized: written(
        withIdentifier(synthesizedResourceOf(edit, [fromPharmacy.resource, fromClinic.resource]), [
          { system: SOURCE, value: 'lab-tyra' },
          { system: OTHER_SOURCE, value: 'rx-tyra' },
          { system: SOURCE, value: 'clinic-tyra' },
        ])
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

describe('synthesizedResourceOf, names', () => {
  it("should keep a patient's current and former names, leaving out each the other covers", () => {
    // Arrange — her current name is Nadia Toby Okafor, her former Toby Ellis Okafor, one name a record
    const names = [
      { family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' },
      { family: 'Okafor', given: ['Nadia'] },
      { family: 'OKAFOR', given: ['NADIA', 'TOBY'], text: 'OKAFOR, NADIA TOBY' },
      { family: 'OKAFOR', given: ['TOBY'], text: 'OKAFOR TOBY' },
    ]
    const [first, ...others] = names.map((name) => patient({ name: [name] }))

    // Act
    const synthesized = synthesizedResourceOf(Option.getOrThrow(Option.fromNullable(first)), others)

    // Assert
    expect(written(synthesized)).toEqual({
      resourceType: 'Patient',
      name: [
        { family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' },
        { family: 'Okafor', given: ['Nadia', 'TOBY'], text: 'Okafor, Nadia TOBY' },
      ],
    })
  })

  it("should fold a practitioner's names into the fullest, with the prefix it lacked, the terminal record's own names too", () => {
    const synthesized = synthesizedResourceOf(
      practitioner({
        name: [
          { family: 'HALLORAN', given: ['SIMON', 'PAUL'], text: 'SIMON PAUL HALLORAN' },
          { family: 'HALLORAN', given: ['SIMON'], text: 'SIMON HALLORAN' },
          { family: 'HALLORAN', given: ['SIMON'], prefix: ['DR.'], text: 'HALLORAN DR. SIMON' },
        ],
      }),
      []
    )

    expect(written(synthesized)).toEqual({
      resourceType: 'Practitioner',
      name: [
        {
          family: 'HALLORAN',
          given: ['SIMON', 'PAUL'],
          prefix: ['DR.'],
          text: 'SIMON PAUL HALLORAN',
        },
      ],
    })
  })

  it('should leave an Organization name, a string, as it stands', () => {
    const organization = (name: string): FhirResource =>
      Schema.decodeUnknownSync(FhirResourceSchema)({ resourceType: 'Organization', name })

    expect(
      written(synthesizedResourceOf(organization('LifeLabs'), [organization('LIFELABS')]))
    ).toEqual({
      resourceType: 'Organization',
      name: 'LifeLabs',
    })
  })
})

/** A Tyra of the file `fileName`, keyed by `value` in `system`, with the wire `fields`. */
const tyraFrom = (
  fileName: string,
  value: string,
  fields: object,
  system: string = SOURCE
): FileSetRecord.Type =>
  fileSetRecordOf(detached(tyraWire(value, fields, system)), 'tyra', fileName)

/** The records of `fileSetRecords` to combine: the first terminal, the rest its other constituents in order. */
const constituentsInOrder = ([
  terminal,
  ...otherConstituents
]: readonly FileSetRecord.Type[]): RecordsToCombine => ({
  terminal: keyOf(Option.getOrThrow(Option.fromNullable(terminal))),
  otherConstituents: otherConstituents.map(keyOf),
})

describe('synthesizedCombinationOf, the values set aside', () => {
  it('should name each value a record states that the synthesis does not hold, by record then field, and why', () => {
    // Arrange — two records' Tyras that agree on her name and birth date and differ on the rest
    const lab = tyraFrom('lifelabs.pdf', 'lab-tyra', {
      gender: 'female',
      deceasedBoolean: false,
      extension: [{ url: 'urn:eyes', valueString: 'brown' }],
    })
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      {
        gender: 'male',
        deceasedDateTime: '2020-01-02T03:04:05.000Z',
        extension: [
          { url: 'urn:eyes', valueString: 'brown' },
          { url: 'urn:eyes', valueString: 'green' },
        ],
        link: [{ other: { reference: 'Patient/other' }, type: 'seealso' }],
        text: { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml">B</div>' },
      },
      OTHER_SOURCE
    )
    const clinic = tyraFrom('clinic.har', 'clinic-tyra', {
      gender: 'other',
      modifierExtension: [{ url: 'urn:modifier', valueBoolean: true }],
    })

    // Act
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(
        planOf([lab, pharmacy, clinic]),
        constituentsInOrder([lab, pharmacy, clinic])
      )
    )

    // Assert — in the order the resource is written; the identifiers, the narrative, the name and the birth date they share, and the eyes both state, are not among them
    expect(combination.valuesSetAside).toEqual([
      {
        record: keyOf(pharmacy),
        field: 'extension',
        value: { url: 'urn:eyes', valueString: 'green' },
        reason: SetAsideReason.ExtensionOfSameUrlStands({
          standing: { url: 'urn:eyes', valueString: 'brown' },
        }),
      },
      {
        record: keyOf(pharmacy),
        field: 'deceasedDateTime',
        value: '2020-01-02T03:04:05.000Z',
        reason: SetAsideReason.AnotherVariantStands({
          standingVariant: 'deceasedBoolean',
          standing: false,
        }),
      },
      {
        record: keyOf(pharmacy),
        field: 'gender',
        value: 'male',
        reason: SetAsideReason.AnotherValueStands({ standing: 'female' }),
      },
      {
        record: keyOf(pharmacy),
        field: 'link',
        value: { other: { reference: 'Patient/other' }, type: 'seealso' },
        reason: SetAsideReason.MeaningfulInItsOwnRecordOnly(),
      },
      {
        record: keyOf(clinic),
        field: 'modifierExtension',
        value: { url: 'urn:modifier', valueBoolean: true },
        reason: SetAsideReason.MeaningfulInItsOwnRecordOnly(),
      },
      {
        record: keyOf(clinic),
        field: 'gender',
        value: 'other',
        reason: SetAsideReason.AnotherValueStands({ standing: 'female' }),
      },
    ])
  })

  it("should name each name another covers, the terminal record's own among them, with the name that stands", () => {
    // Arrange — the lab writes her current name two ways, the pharmacy her former name, the clinic it again
    const lab = tyraFrom('lifelabs.pdf', 'lab-tyra', {
      name: [
        { family: 'Okafor', given: ['Nadia'] },
        { family: 'OKAFOR', given: ['NADIA', 'TOBY'], text: 'OKAFOR, NADIA TOBY' },
      ],
    })
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      { name: [{ family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' }] },
      OTHER_SOURCE
    )
    const clinic = tyraFrom('clinic.har', 'clinic-tyra', {
      name: [{ family: 'OKAFOR', given: ['TOBY'], text: 'OKAFOR TOBY' }],
    })

    // Act
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(
        planOf([lab, pharmacy, clinic]),
        constituentsInOrder([lab, pharmacy, clinic])
      )
    )

    // Assert
    const nadiaTobyOkafor = {
      family: 'Okafor',
      given: ['Nadia', 'TOBY'],
      text: 'Okafor, Nadia TOBY',
    }
    const tobyOkafor = { family: 'OKAFOR', given: ['TOBY'], text: 'TOBY OKAFOR' }
    expect({
      names: writtenNamesOf(combination.synthesized),
      valuesSetAside: combination.valuesSetAside,
    }).toEqual({
      names: [nadiaTobyOkafor, tobyOkafor],
      valuesSetAside: [
        {
          record: keyOf(lab),
          field: 'name',
          value: { family: 'Okafor', given: ['Nadia'] },
          reason: SetAsideReason.CoveredByAnotherEntry({ standing: nadiaTobyOkafor }),
        },
        {
          record: keyOf(clinic),
          field: 'name',
          value: { family: 'OKAFOR', given: ['TOBY'], text: 'OKAFOR TOBY' },
          reason: SetAsideReason.CoveredByAnotherEntry({ standing: tobyOkafor }),
        },
      ],
    })
  })

  it('should not name the name that stands, though it took a prefix from the name it covers', () => {
    const fullest = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: SOURCE, value: 'halloran-1' }],
        name: [{ family: 'HALLORAN', given: ['SIMON', 'PAUL'], text: 'SIMON PAUL HALLORAN' }],
      }),
      'halloran',
      'a.har'
    )
    const titled = fileSetRecordOf(
      detached({
        resourceType: 'Practitioner',
        identifier: [{ system: SOURCE, value: 'halloran-2' }],
        name: [
          { family: 'HALLORAN', given: ['SIMON'], prefix: ['DR.'], text: 'HALLORAN DR. SIMON' },
        ],
      }),
      'halloran',
      'b.har'
    )

    const combination = Either.getOrThrow(
      synthesizedCombinationOf(planOf([fullest, titled]), constituentsInOrder([fullest, titled]))
    )

    expect(combination.valuesSetAside).toEqual([
      {
        record: keyOf(titled),
        field: 'name',
        value: {
          family: 'HALLORAN',
          given: ['SIMON'],
          prefix: ['DR.'],
          text: 'HALLORAN DR. SIMON',
        },
        reason: SetAsideReason.CoveredByAnotherEntry({
          standing: {
            family: 'HALLORAN',
            given: ['SIMON', 'PAUL'],
            prefix: ['DR.'],
            text: 'SIMON PAUL HALLORAN',
          },
        }),
      },
    ])
  })
})

describe('synthesizedCombinationOf, the identifiers', () => {
  /** The identifiers' values of every Patient `plan` writes, by Patient. */
  const writtenIdentifierValues = (plan: ImportPlan.Type): readonly (readonly string[])[] =>
    patientsWrittenBy(plan).map(({ identifier }) => identifier.map(({ value }) => value ?? ''))

  /** `plan` with the records of `recordsToCombine` combined as the dialog combines them: the synthesis accepted as it is, with `change` made to it. */
  const combinedAsAccepted = (
    plan: ImportPlan.Type,
    recordsToCombine: RecordsToCombine,
    change: (accepted: object) => object = (accepted) => accepted
  ): ImportPlan.Type => {
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
    const accepted = Schema.decodeUnknownSync(FhirResourceSchema)(
      change(Schema.encodeSync(FhirResourceSchema)(combination.synthesized))
    )
    return Either.getOrThrow(
      combineIncomingRecords(plan, {
        ...recordsToCombine,
        editOfTerminal: editOfTerminalFrom(combination, accepted),
      })
    )
  }

  it('should show every identifier the combination writes, and write each once, the edit holding only its own', () => {
    // Arrange
    const plan = planOf([fromLab, fromPharmacy, fromClinic])
    const recordsToCombine = constituentsInOrder([fromLab, fromPharmacy, fromClinic])

    // Act — the synthesis accepted with her gender changed
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
    const combined = combinedAsAccepted(plan, recordsToCombine, (accepted) => ({
      ...accepted,
      gender: 'other',
    }))

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      written: writtenIdentifierValues(combined),
      edit: Option.map(RecordReviewed.editIfAny(entryIn(combined, fromLab)), (edit) =>
        identifiersOf(edit).map(({ value }) => value)
      ),
    }).toEqual({
      shown: ['lab-tyra', 'rx-tyra', 'clinic-tyra'],
      written: [['lab-tyra', 'rx-tyra', 'clinic-tyra']],
      edit: Option.some(['lab-tyra']),
    })
  })

  it('should take a record back out with its identifiers, the edit staying', () => {
    // Arrange
    const combined = combinedAsAccepted(
      planOf([fromLab, fromPharmacy, fromClinic]),
      constituentsInOrder([fromLab, fromPharmacy, fromClinic]),
      (accepted) => ({ ...accepted, gender: 'other' })
    )

    // Act — the pharmacy's Tyra saved as new on her own
    const takenOut = ImportPlan.choose(
      combined,
      [keyOf(fromPharmacy)],
      RecordChoice.SaveAsNewRecord()
    )

    // Assert
    expect({
      written: writtenIdentifierValues(takenOut),
      isEdited: RecordReviewed.isEdited(entryIn(takenOut, fromLab)),
    }).toEqual({
      written: [['lab-tyra', 'clinic-tyra'], ['rx-tyra']],
      isEdited: true,
    })
  })

  it('should give no edit for the synthesis accepted as it is when the others add only identifiers', () => {
    // Arrange — the pharmacy's Tyra says what the lab's does, under her own identifier
    const sameTyra = tyraFrom('rexall.har', 'rx-tyra', { gender: 'female' }, OTHER_SOURCE)
    const plan = planOf([fromLab, sameTyra])
    const recordsToCombine = constituentsInOrder([fromLab, sameTyra])

    // Act
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      edit: editOfTerminalFrom(combination, combination.synthesized),
    }).toEqual({ shown: ['lab-tyra', 'rx-tyra'], edit: Option.none() })
  })

  it('should write each identifier once into the server record the terminal record goes into', () => {
    // Arrange — the lab's Tyra goes into the server's Tyra
    const plan = ImportPlan.choose(
      planOf(
        [fromLab, fromPharmacy],
        serverHolding([[keyOf(fromLab), fuzzyMatches([storedTyra, 'possible'])]])
      ),
      [keyOf(fromLab)],
      RecordChoice.mergeTakingNoField(storedTyra)
    )
    const recordsToCombine = constituentsInOrder([fromLab, fromPharmacy])

    // Act
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
    const combined = combinedAsAccepted(plan, recordsToCombine, (accepted) => ({
      ...accepted,
      gender: 'other',
    }))

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      written: writtenIdentifierValues(combined),
    }).toEqual({
      shown: ['stored-tyra', 'lab-tyra', 'rx-tyra'],
      written: [['stored-tyra', 'lab-tyra', 'rx-tyra']],
    })
  })

  it('should keep in the edit an identifier a prior edit of the terminal record held, and one the reviewer adds', () => {
    // Arrange — the lab's Tyra edited to carry a health card number too
    const base = planOf([fromLab, fromPharmacy])
    const priorEdit = withIdentifier(RecordReviewed.reviewedResourceOf(entryIn(base, fromLab)), [
      { system: SOURCE, value: 'lab-tyra' },
      { system: 'urn:health-card', value: 'card-1' },
    ])
    const plan = ImportPlan.setEdit(base, keyOf(fromLab), Option.some(priorEdit))
    const recordsToCombine = constituentsInOrder([fromLab, fromPharmacy])

    // Act — the synthesis accepted with one more identifier typed in
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))
    const combined = combinedAsAccepted(plan, recordsToCombine, (accepted) => ({
      ...accepted,
      identifier: [
        ...Schema.decodeUnknownSync(Schema.Struct({ identifier: Schema.Array(Schema.Unknown) }))(
          accepted
        ).identifier,
        { system: 'urn:typed', value: 'typed-1' },
      ],
    }))

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      edit: Option.map(RecordReviewed.editIfAny(entryIn(combined, fromLab)), (edit) =>
        identifiersOf(edit).map(({ value }) => value)
      ),
      written: writtenIdentifierValues(combined),
    }).toEqual({
      shown: ['lab-tyra', 'card-1', 'rx-tyra'],
      edit: Option.some(['lab-tyra', 'card-1', 'typed-1']),
      written: [['lab-tyra', 'card-1', 'typed-1', 'rx-tyra']],
    })
  })

  it('should say an identifier of another constituent with no system is set aside, which is neither shown nor written', () => {
    // Arrange — the pharmacy's Tyra also carries a number with no system
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      {
        identifier: [{ system: OTHER_SOURCE, value: 'rx-tyra' }, { value: 'loose-1' }],
      },
      OTHER_SOURCE
    )
    const plan = planOf([fromLab, pharmacy])
    const recordsToCombine = constituentsInOrder([fromLab, pharmacy])

    // Act
    const combination = Either.getOrThrow(synthesizedCombinationOf(plan, recordsToCombine))

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      written: writtenIdentifierValues(combinedAsAccepted(plan, recordsToCombine)),
      valuesSetAside: combination.valuesSetAside,
    }).toEqual({
      shown: ['lab-tyra', 'rx-tyra'],
      written: [['lab-tyra', 'rx-tyra']],
      valuesSetAside: [
        {
          record: keyOf(pharmacy),
          field: 'identifier',
          value: { value: 'loose-1' },
          reason: SetAsideReason.IdentifierWithoutSystemOrValue(),
        },
      ],
    })
  })

  it('should say an identifier with no system is set aside for a record combined earlier in a chain, naming that record', () => {
    // Arrange — the clinic's Tyra, with a loose number, combined into the pharmacy's first
    const clinic = tyraFrom('clinic.har', 'clinic-tyra', {
      identifier: [{ system: SOURCE, value: 'clinic-tyra' }, { value: 'loose-2' }],
    })
    const plan = Either.getOrThrow(
      combineIncomingRecords(planOf([fromLab, fromPharmacy, clinic]), {
        ...constituentsInOrder([fromPharmacy, clinic]),
        editOfTerminal: Option.none(),
      })
    )

    // Act — the pharmacy's Tyra, and the clinic's with her, into the lab's
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(plan, constituentsInOrder([fromLab, fromPharmacy]))
    )

    // Assert
    expect({
      shown: identifiersOf(combination.synthesized).map(({ value }) => value),
      valuesSetAside: combination.valuesSetAside.filter(({ field }) => field === 'identifier'),
    }).toEqual({
      shown: ['lab-tyra', 'rx-tyra', 'clinic-tyra'],
      valuesSetAside: [
        {
          record: keyOf(clinic),
          field: 'identifier',
          value: { value: 'loose-2' },
          reason: SetAsideReason.IdentifierWithoutSystemOrValue(),
        },
      ],
    })
  })
})

describe('synthesizedCombinationOf, two records’ names', () => {
  /** The names the combination of `lab` and `pharmacy` shows, and the values it sets aside. */
  const namesAndSetAsideOf = (
    lab: FileSetRecord.Type,
    pharmacy: FileSetRecord.Type
  ): { readonly names: unknown; readonly valuesSetAside: unknown } => {
    const combination = Either.getOrThrow(
      synthesizedCombinationOf(planOf([lab, pharmacy]), constituentsInOrder([lab, pharmacy]))
    )
    return {
      names: writtenNamesOf(combination.synthesized),
      valuesSetAside: combination.valuesSetAside,
    }
  }

  it('should hold a name in mixed case though the terminal record writes it in capitals, setting nothing aside', () => {
    const lab = tyraFrom('lifelabs.pdf', 'lab-tyra', {
      name: [{ family: 'ASHFORD', given: ['TYRA'], text: 'ASHFORD, TYRA' }],
    })
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      { name: [{ family: 'Ashford', given: ['Tyra'], text: 'Ashford, Tyra' }] },
      OTHER_SOURCE
    )

    expect(namesAndSetAsideOf(lab, pharmacy)).toEqual({
      names: [{ family: 'Ashford', given: ['Tyra'], text: 'Ashford, Tyra' }],
      valuesSetAside: [],
    })
  })

  it('should keep both names of a senior and a junior, setting nothing aside', () => {
    const lab = tyraFrom('lifelabs.pdf', 'lab-tyra', {
      name: [{ family: 'Ashford', given: ['Tyra'], suffix: ['Sr'] }],
    })
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      { name: [{ family: 'Ashford', given: ['Tyra'], suffix: ['Jr'] }] },
      OTHER_SOURCE
    )

    expect(namesAndSetAsideOf(lab, pharmacy)).toEqual({
      names: [
        { family: 'Ashford', given: ['Tyra'], suffix: ['Sr'] },
        { family: 'Ashford', given: ['Tyra'], suffix: ['Jr'] },
      ],
      valuesSetAside: [],
    })
  })

  it('should keep a current name beside a maiden name, setting nothing aside', () => {
    const lab = tyraFrom('lifelabs.pdf', 'lab-tyra', {
      name: [{ family: 'Ashford', given: ['Tyra'] }],
    })
    const pharmacy = tyraFrom(
      'rexall.har',
      'rx-tyra',
      {
        name: [
          {
            use: 'maiden',
            family: 'Ashford',
            given: ['Tyra', 'Jane'],
            period: { end: '2010-12-31T23:59:59.999Z' },
          },
        ],
      },
      OTHER_SOURCE
    )

    expect(namesAndSetAsideOf(lab, pharmacy)).toEqual({
      names: [
        { family: 'Ashford', given: ['Tyra'] },
        {
          use: 'maiden',
          family: 'Ashford',
          given: ['Tyra', 'Jane'],
          period: { end: '2010-12-31T23:59:59.999Z' },
        },
      ],
      valuesSetAside: [],
    })
  })
})
