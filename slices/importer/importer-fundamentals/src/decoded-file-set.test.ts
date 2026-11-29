import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  Binary,
  DocumentReference,
  type FhirResourceWithId,
  MedicationDispense,
  MedicationRequest,
  Observation,
  Patient,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Option, Schema } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'

import * as DecodedFileSet from './decoded-file-set.ts'
import type * as FileSetRecord from './file-set-record.ts'
import type * as FileSetRow from './file-set-row.ts'
import * as FormatDecode from './format-decode.ts'
import type * as PickedFile from './picked-file.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * Covers Place's half of a decoded set: adopting every section's
 * detached records under one adoption, and the titles a decoder gives them.
 */

const BASE_URL = 'https://source.example/fhir'

const detachTest = DetachedResource.fromServerRecord(BASE_URL)

const decodePatient = Schema.decodeUnknownSync(Patient.Schema)
const decodeObservation = Schema.decodeUnknownSync(Observation.Schema)
const decodeBinary = Schema.decodeUnknownSync(Binary.Schema)
const decodeDocumentReference = Schema.decodeUnknownSync(DocumentReference.Schema)

const patient = (id: string | null): DetachedResource.Type =>
  detachTest(decodePatient({ resourceType: 'Patient', ...(id === null ? {} : { id }) }))

/** The Patient with `id` on the source, carrying `identifier` behind the key its id gives it. */
const patientWith = (
  id: string,
  identifier: readonly Record<string, unknown>[]
): DetachedResource.Type => detachTest(decodePatient({ resourceType: 'Patient', id, identifier }))

const HEALTH_CARD_SYSTEM = 'https://health.example/health-card-number'

/** A logical reference to the Patient carrying the health card number `value`. */
const byHealthCard = (value: string): Record<string, unknown> => ({
  type: 'Patient',
  identifier: { system: HEALTH_CARD_SYSTEM, value },
})

const observationOn = (subject: Record<string, unknown>): DetachedResource.Type =>
  detachTest(
    decodeObservation({
      resourceType: 'Observation',
      id: 'obs-1',
      status: 'final',
      code: { text: 'Weight' },
      subject,
    })
  )

/** A section of `resources`, each under a local key that is its position. */
const sectionOf = (
  title: string,
  resources: readonly DetachedResource.Type[]
): Section.Type<FileSetRecord.Type> =>
  Section.make(
    title,
    resources.map((resource, index) => ({
      localKey: `${title}:${index}`,
      resource,
      sourceUrl: Option.none(),
    }))
  )

/** The one picked file every set here was read from. */
const PICKED_FILE: PickedFile.Type = { id: '0:a.har', fileName: 'a.har', bytes: new Uint8Array() }

/** The prefix of every importer-assigned key of a set read from {@link PICKED_FILE}. */
const KEY_PREFIX = FormatDecode.keyPrefix(PICKED_FILE)

/** The file set of `sections`, read from {@link PICKED_FILE}, with no notes. */
const fileSetOf = (sections: readonly Section.Type<FileSetRecord.Type>[]): DecodedFileSet.Type => ({
  pickedFiles: [DecodedFileSet.unidentified(PICKED_FILE)],
  sectionedList: SectionedList.make(sections),
  notes: [],
})

/** A minter that counts: `minted-1`, `minted-2`, …. */
const countingMinter = (): (() => string) => {
  let minted = 0
  return () => {
    minted += 1
    return `minted-${minted}`
  }
}

const adoptedIn = (
  sections: readonly Section.Type<FileSetRecord.Type>[]
): readonly FhirResourceWithId[] =>
  SectionedList.rows(
    Effect.runSync(DecodedFileSet.adopt(fileSetOf(sections), KEY_PREFIX, countingMinter()))
      .sectionedList
  ).map(({ resource }) => resource)

const subjectOf = (resource: FhirResourceWithId | undefined): string | null | undefined =>
  resource?.resourceType === 'Observation' ? resource.subject?.reference : undefined

describe('DecodedFileSet.adopt', () => {
  it('stores a keyed record under the id its key derives', () => {
    const [adopted] = adoptedIn([sectionOf('people', [patient('pat-7')])])
    expect(adopted?.id).toBe(localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-7'))
  })

  it('stores each keyless record under an id the injected minter mints, in review order', () => {
    const binary = detachTest(decodeBinary({ resourceType: 'Binary', contentType: 'text/plain' }))
    expect(
      adoptedIn([sectionOf('a', [patient(null)]), sectionOf('b', [binary])]).map(({ id }) => id)
    ).toEqual(['minted-1', 'minted-2'])
  })

  it("resolves a reference to a record in another of the set's sections", () => {
    const [person, observation] = adoptedIn([
      sectionOf('people', [patient('pat-7')]),
      sectionOf('results', [observationOn({ reference: 'Patient/pat-7' })]),
    ])
    expect(subjectOf(observation)).toBe(`Patient/${person?.id}`)
  })

  // As a FHIR server leaves a conditional reference that matches nothing in
  // the transaction: nothing is stored under the id its key would derive.
  it('leaves a reference to a record the set does not hold logical', () => {
    const [observation] = adoptedIn([
      sectionOf('results', [observationOn({ reference: 'Patient/pat-9' })]),
    ])
    expect(subjectOf(observation)).toBeNull()
  })

  it('leaves a logical reference by an identifier no record of the set is keyed by', () => {
    const account = {
      type: 'Patient',
      identifier: { system: 'https://portal.example/fhir/identifier/customer-id', value: 'acct-1' },
    }
    const [observation] = adoptedIn([sectionOf('results', [observationOn(account)])])
    expect(observation?.resourceType === 'Observation' ? observation.subject : null).toMatchObject({
      reference: null,
      ...account,
      identifier: { system: new URL(account.identifier.system), value: 'acct-1' },
    })
  })

  // As a FHIR conditional reference matches a record by any of its identifiers.
  it('resolves a reference by an identifier of a record other than its key', () => {
    const [person, observation] = adoptedIn([
      sectionOf('people', [
        patientWith('pat-7', [{ system: HEALTH_CARD_SYSTEM, value: '1234-567-890' }]),
      ]),
      sectionOf('results', [observationOn(byHealthCard('1234-567-890'))]),
    ])
    expect(subjectOf(observation)).toBe(`Patient/${person?.id}`)
  })

  it('leaves a reference by an identifier two records of the set share logical, naming neither', () => {
    const sharedCard = [{ system: HEALTH_CARD_SYSTEM, value: '1234-567-890' }]
    const [first, , byCard, byKey] = adoptedIn([
      sectionOf('people', [patientWith('pat-7', sharedCard), patientWith('pat-8', sharedCard)]),
      sectionOf('results', [
        observationOn(byHealthCard('1234-567-890')),
        observationOn({ reference: 'Patient/pat-7' }),
      ]),
    ])
    expect([subjectOf(byCard), subjectOf(byKey)]).toEqual([null, `Patient/${first?.id}`])
  })

  it('resolves a reference to a record listing its key, or another identifier, twice', () => {
    const card = { system: HEALTH_CARD_SYSTEM, value: '1234-567-890' }
    const [person, byCard, byKey] = adoptedIn([
      sectionOf('people', [
        patientWith('pat-7', [card, { system: `${BASE_URL}/Patient`, value: 'pat-7' }, card]),
      ]),
      sectionOf('results', [
        observationOn(byHealthCard('1234-567-890')),
        observationOn({ reference: 'Patient/pat-7' }),
      ]),
    ])
    expect([subjectOf(byCard), subjectOf(byKey)]).toEqual([
      `Patient/${person?.id}`,
      `Patient/${person?.id}`,
    ])
  })

  // A keyless record's id is minted at import, so nothing names it by key:
  // not even an identifier it carries behind an unqualified first one.
  it('leaves a reference to a keyless record of the set logical, whatever identifiers it carries', () => {
    const keyless = detachTest(
      decodePatient({
        resourceType: 'Patient',
        identifier: [{ value: 'unqualified' }, { system: `${BASE_URL}/Patient`, value: 'pat-7' }],
      })
    )
    const [person, observation] = adoptedIn([
      sectionOf('people', [keyless]),
      sectionOf('results', [observationOn({ reference: 'Patient/pat-7' })]),
    ])
    expect([person?.id, subjectOf(observation)]).toEqual(['minted-1', null])
  })
})

describe("DecodedFileSet.adopt, a dispense's subject and its prescription's", () => {
  const decodeRequest = Schema.decodeUnknownSync(MedicationRequest.Schema)
  const decodeDispense = Schema.decodeUnknownSync(MedicationDispense.Schema)

  const RX_NUMBER_SYSTEM = 'https://pharmacy.example/rx-number'

  /**
   * The prescription `id` on the source, for the Patient `patientId`, carrying
   * `identifier` behind the key its id gives it.
   */
  const prescriptionFor = (
    id: string,
    patientId: string,
    identifier: readonly Record<string, unknown>[] = []
  ): DetachedResource.Type =>
    detachTest(
      decodeRequest({
        resourceType: 'MedicationRequest',
        id,
        identifier,
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        subject: { reference: `Patient/${patientId}` },
      })
    )

  /**
   * A fill of `prescriptions`, each a prescription's id on the source or a
   * reference wire to it, on `subject` when it has one.
   */
  const dispenseOf = (
    subject: Record<string, unknown> | null,
    prescriptions: readonly (string | Record<string, unknown>)[]
  ): DetachedResource.Type =>
    detachTest(
      decodeDispense({
        resourceType: 'MedicationDispense',
        id: 'fill-1',
        status: 'completed',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        ...(subject === null ? {} : { subject }),
        authorizingPrescription: prescriptions.map((prescription) =>
          typeof prescription === 'string'
            ? { reference: `MedicationRequest/${prescription}` }
            : prescription
        ),
      })
    )

  /** The adopted dispense and the Patient its prescription `rx-7` is for, read out of `records`. */
  const adoptedFill = (
    records: readonly DetachedResource.Type[]
  ): { readonly dispense: FhirResourceWithId | undefined; readonly onPrescription: unknown } => {
    const adopted = adoptedIn([sectionOf('records', records)])
    const request = adopted.find(({ resourceType }) => resourceType === 'MedicationRequest')
    return {
      dispense: adopted.find(({ resourceType }) => resourceType === 'MedicationDispense'),
      onPrescription: request?.resourceType === 'MedicationRequest' ? request.subject : undefined,
    }
  }

  const subjectOfDispense = (dispense: FhirResourceWithId | undefined): unknown =>
    dispense?.resourceType === 'MedicationDispense' ? dispense.subject : undefined

  it.each([
    {
      name: 'it has no subject',
      records: [patient('pat-7'), prescriptionFor('rx-7', 'pat-7'), dispenseOf(null, ['rx-7'])],
    },
    {
      name: 'it names its prescription by an identifier other than its key',
      records: [
        patient('pat-7'),
        prescriptionFor('rx-7', 'pat-7', [{ system: RX_NUMBER_SYSTEM, value: '7000' }]),
        dispenseOf(null, [
          { type: 'MedicationRequest', identifier: { system: RX_NUMBER_SYSTEM, value: '7000' } },
        ]),
      ],
    },
    {
      name: 'its prescriptions agree on one Patient',
      records: [
        patient('pat-7'),
        prescriptionFor('rx-7', 'pat-7'),
        prescriptionFor('rx-8', 'pat-7'),
        dispenseOf(null, ['rx-7', 'rx-8']),
      ],
    },
    {
      name: 'one of two copies of its prescription names no Patient of the set',
      records: [
        patient('pat-7'),
        prescriptionFor('rx-7', 'pat-7'),
        prescriptionFor('rx-7', 'pat-9'),
        dispenseOf(null, ['rx-7']),
      ],
    },
  ])(
    "takes its prescription's subject, as the prescription spells it, when $name",
    ({ records }) => {
      const { dispense, onPrescription } = adoptedFill(records)
      expect(subjectOfDispense(dispense)).toEqual(onPrescription)
      expect(onPrescription).toMatchObject({
        reference: `Patient/${localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-7')}`,
      })
    }
  )

  it.each([
    {
      name: 'its prescription is not in the set',
      records: [patient('pat-7'), dispenseOf(null, ['rx-7'])],
    },
    {
      name: "its prescription's subject names no Patient of the set",
      records: [patient('pat-7'), prescriptionFor('rx-7', 'pat-9'), dispenseOf(null, ['rx-7'])],
    },
    {
      name: 'its prescriptions name different Patients',
      records: [
        patient('pat-7'),
        patient('pat-8'),
        prescriptionFor('rx-7', 'pat-7'),
        prescriptionFor('rx-8', 'pat-8'),
        dispenseOf(null, ['rx-7', 'rx-8']),
      ],
    },
    {
      name: "one of its prescriptions' subject names no Patient of the set",
      records: [
        patient('pat-7'),
        prescriptionFor('rx-7', 'pat-7'),
        prescriptionFor('rx-8', 'pat-9'),
        dispenseOf(null, ['rx-7', 'rx-8']),
      ],
    },
    {
      name: 'the copies of its prescription name different Patients',
      records: [
        patient('pat-7'),
        patient('pat-8'),
        prescriptionFor('rx-7', 'pat-7'),
        prescriptionFor('rx-7', 'pat-8'),
        dispenseOf(null, ['rx-7']),
      ],
    },
    {
      name: 'it names its prescription by an identifier alone, stating no type',
      records: [
        patient('pat-7'),
        prescriptionFor('rx-7', 'pat-7', [{ system: RX_NUMBER_SYSTEM, value: '7000' }]),
        dispenseOf(null, [{ identifier: { system: RX_NUMBER_SYSTEM, value: '7000' } }]),
      ],
    },
  ])('leaves it with no subject when $name', ({ records }) => {
    const { dispense } = adoptedFill(records)
    expect(subjectOfDispense(dispense)).toBeNull()
  })

  // A subject the source stated is who received the fill, whatever the
  // prescription says, even one the set cannot resolve.
  it.each([
    { name: 'a contained Patient', subject: { reference: '#recipient' } },
    {
      name: "another server's Patient, by its URL",
      subject: { reference: 'https://other.example/fhir/Patient/123' },
    },
    {
      name: 'a Group, by an identifier',
      subject: {
        type: 'Group',
        identifier: { system: 'https://portal.example/fhir/identifier/household', value: 'h-1' },
      },
    },
    // `fromServerRecord` turns the literal into a logical reference by the
    // source's id, which no record of the set is keyed by.
    {
      name: 'a Patient of the source the set does not hold',
      subject: { reference: 'Patient/123' },
    },
    {
      name: 'a Patient by an identifier no record of the set carries',
      subject: byHealthCard('1111'),
    },
    {
      name: 'a Patient by an identifier with no system',
      subject: { type: 'Patient', identifier: { value: '1111' } },
    },
  ])('keeps a subject naming $name', ({ subject }) => {
    const fill = dispenseOf(subject, ['rx-7'])
    const { dispense } = adoptedFill([patient('pat-7'), prescriptionFor('rx-7', 'pat-7'), fill])
    expect(subjectOfDispense(dispense)).toEqual(
      fill.resourceType === 'MedicationDispense' ? fill.subject : undefined
    )
  })

  it('keeps a subject naming a Patient by an identifier two Patients of the set share', () => {
    const fill = dispenseOf(byHealthCard('1111'), ['rx-7'])
    const { dispense } = adoptedFill([
      patientWith('pat-7', [{ system: HEALTH_CARD_SYSTEM, value: '1111' }]),
      patientWith('pat-8', [{ system: HEALTH_CARD_SYSTEM, value: '1111' }]),
      prescriptionFor('rx-7', 'pat-7'),
      fill,
    ])
    expect(subjectOfDispense(dispense)).toEqual(
      fill.resourceType === 'MedicationDispense' ? fill.subject : undefined
    )
  })

  // A decoder writing its records detached may keep a literal `Patient/<id>`
  // the set does not hold: `fromServerRecord` would turn one into a logical
  // reference.
  it('keeps a literal subject naming a Patient the set does not hold', () => {
    const subject = Schema.decodeUnknownSync(IdentifierAndReference.ReferenceSchema)({
      reference: 'Patient/123',
    })
    const fill = dispenseOf(null, ['rx-7'])
    const { dispense } = adoptedFill([
      patient('pat-7'),
      prescriptionFor('rx-7', 'pat-7'),
      fill.resourceType === 'MedicationDispense' ? { ...fill, subject } : fill,
    ])
    expect(subjectOfDispense(dispense)).toEqual(subject)
  })

  it('leaves a dispense whose subject names a Patient of the set on that Patient', () => {
    const { dispense } = adoptedFill([
      patient('pat-7'),
      patient('pat-8'),
      prescriptionFor('rx-7', 'pat-7'),
      dispenseOf({ reference: 'Patient/pat-8' }, ['rx-7']),
    ])
    expect(subjectOfDispense(dispense)).toMatchObject({
      reference: `Patient/${localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-8')}`,
    })
  })

  it('files the dispense on its prescription’s subject before adoption, every record still detached', () => {
    // Arrange
    const prescription = prescriptionFor('rx-7', 'pat-7')
    const records = [patient('pat-7'), prescription, dispenseOf(null, ['rx-7'])]

    // Act
    const placed = SectionedList.rows(
      Effect.runSync(
        DecodedFileSet.placedRecordsOf(
          SectionedList.make([sectionOf('records', records)]),
          countingMinter()
        )
      )
    )

    // Assert
    expect(
      placed.map(({ record: { resource } }) => ({
        id: resource.id,
        subject:
          resource.resourceType === 'MedicationDispense' ? resource.subject : 'not a dispense',
      }))
    ).toEqual([
      { id: null, subject: 'not a dispense' },
      { id: null, subject: 'not a dispense' },
      {
        id: null,
        subject: prescription.resourceType === 'MedicationRequest' ? prescription.subject : null,
      },
    ])
  })
})

describe('DecodedFileSet.adopt, the placeholders its references call for', () => {
  const decodeRequest = Schema.decodeUnknownSync(MedicationRequest.Schema)
  const decodeDispense = Schema.decodeUnknownSync(MedicationDispense.Schema)

  const NAME_SYSTEM = 'https://pharmacy.example/practitioner-name'

  /** A logical reference to the provider named `name` in {@link NAME_SYSTEM}, shown as `display`. */
  const byName = (name: string, display: string | null = name): Record<string, unknown> => ({
    type: 'Practitioner',
    identifier: { system: NAME_SYSTEM, value: name },
    ...(display === null ? {} : { display }),
  })

  /** The prescription `id` on the source, for `pat-7`, requested by `requester`. */
  const prescriptionBy = (id: string, requester: Record<string, unknown>): DetachedResource.Type =>
    detachTest(
      decodeRequest({
        resourceType: 'MedicationRequest',
        id,
        status: 'active',
        intent: 'order',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        subject: { reference: 'Patient/pat-7' },
        requester,
      })
    )

  /** Every adopted row of `sections`, with its section's title. */
  const rowsIn = (
    sections: readonly Section.Type<FileSetRecord.Type>[]
  ): readonly (FileSetRow.Type & { readonly section: string })[] =>
    Effect.runSync(
      DecodedFileSet.adopt(fileSetOf(sections), KEY_PREFIX, countingMinter())
    ).sectionedList.sections.flatMap(({ title, rows }) =>
      rows.map((row) => ({ ...row, section: title }))
    )

  const requesterOf = (resource: FhirResourceWithId | undefined): unknown =>
    resource?.resourceType === 'MedicationRequest' ? resource.requester : undefined

  const practitionersIn = (
    rows: readonly FileSetRow.Type[]
  ): readonly Extract<FhirResourceWithId, { readonly resourceType: 'Practitioner' }>[] =>
    rows.flatMap(({ resource }) => (resource.resourceType === 'Practitioner' ? [resource] : []))

  it('adds one placeholder Practitioner for three prescriptions naming one provider, named by the display, and resolves each', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        patient('pat-7'),
        prescriptionBy('rx-1', byName('Dr. A Smith')),
        prescriptionBy('rx-2', byName('Dr. A Smith', 'DR A SMITH')),
        prescriptionBy('rx-3', byName('Dr. A Smith')),
      ]),
    ])

    const practitionerId = localResourceId(NAME_SYSTEM, 'Practitioner', 'Dr. A Smith')
    const [placeholder] = practitionersIn(rows)
    expect(practitionersIn(rows)).toHaveLength(1)
    expect({
      id: placeholder?.id,
      identifier: placeholder?.identifier.map(({ system, value }) => [system?.href, value]),
      name: placeholder?.name.map(({ text, family, given }) => ({ text, family, given })),
    }).toEqual({
      id: practitionerId,
      identifier: [[NAME_SYSTEM, 'Dr. A Smith']],
      name: [{ text: 'Dr. A Smith', family: 'Smith', given: ['A'] }],
    })
    const placeholderRow = rows.find(({ resource }) => resource.resourceType === 'Practitioner')
    expect([placeholderRow?.importerAssignedKey, placeholderRow?.title]).toEqual([
      `${KEY_PREFIX}prescriptions:1#implied:Practitioner|${NAME_SYSTEM}|Dr. A Smith`,
      `Practitioner/${practitionerId}`,
    ])
    expect(
      rows.flatMap(({ resource }) =>
        resource.resourceType === 'MedicationRequest' && resource.requester !== null
          ? [
              [
                resource.requester.reference,
                resource.requester.type,
                resource.requester.identifier?.value,
                resource.requester.display,
              ],
            ]
          : []
      )
    ).toEqual(
      ['Dr. A Smith', 'DR A SMITH', 'Dr. A Smith'].map((display) => [
        `Practitioner/${practitionerId}`,
        'Practitioner',
        'Dr. A Smith',
        display,
      ])
    )
  })

  it('adds a placeholder Practitioner a server names by id and never serves, keyed in the server’s system', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        prescriptionBy('rx-1', { reference: 'Practitioner/dr-9', display: 'Dr. Jonathan Brown' }),
      ]),
    ])

    const [placeholder] = practitionersIn(rows)
    expect([
      placeholder?.identifier.map(({ system, value }) => [system?.href, value]),
      placeholder?.name.map(({ text }) => text),
    ]).toEqual([[[`${BASE_URL}/Practitioner`, 'dr-9']], ['Dr. Jonathan Brown']])
    expect(requesterOf(rows[0]?.resource)).toMatchObject({
      reference: `Practitioner/${localResourceId(`${BASE_URL}/Practitioner`, 'Practitioner', 'dr-9')}`,
    })
  })

  it('adds a placeholder Patient a reference names with a display', () => {
    const rows = rowsIn([
      sectionOf('results', [
        observationOn({
          type: 'Patient',
          identifier: { system: HEALTH_CARD_SYSTEM, value: '1234' },
          display: 'Tyra Banks',
        }),
      ]),
    ])

    const [observation, placeholder] = rows.map(({ resource }) => resource)
    expect(
      placeholder?.resourceType === 'Patient'
        ? [placeholder.name.map(({ text }) => text), subjectOf(observation)]
        : placeholder
    ).toEqual([['Tyra Banks'], `Patient/${placeholder?.id}`])
  })

  it('adds no placeholder for a reference with no display, a literal one, or an untyped identifier', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        prescriptionBy('rx-1', byName('Dr. A Smith', null)),
        prescriptionBy('rx-2', {
          reference: 'https://elsewhere.example/Practitioner/1',
          display: 'Dr. B',
        }),
        prescriptionBy('rx-3', {
          identifier: { system: NAME_SYSTEM, value: 'Dr. C Jones' },
          display: 'Dr. C Jones',
        }),
      ]),
    ])

    expect(rows.map(({ resource }) => resource.resourceType)).toEqual([
      'MedicationRequest',
      'MedicationRequest',
      'MedicationRequest',
    ])
    expect(requesterOf(rows[0]?.resource)).toMatchObject({ reference: null })
  })

  it('adds no placeholder for a type whose record needs more than a reference says, or one fhir-r4 does not model', () => {
    const fill = detachTest(
      decodeDispense({
        resourceType: 'MedicationDispense',
        id: 'fill-1',
        status: 'completed',
        medicationCodeableConcept: { text: 'Amoxicillin' },
        authorizingPrescription: [
          {
            type: 'MedicationRequest',
            identifier: { system: 'https://pharmacy.example/rx-number', value: '7000' },
            display: 'Rx 7000',
          },
        ],
        performer: [
          {
            actor: {
              type: 'Organization',
              identifier: { system: 'https://pharmacy.example/store', value: '12' },
              display: 'Store 12',
            },
          },
        ],
      })
    )

    expect(
      rowsIn([sectionOf('fills', [fill])]).map(({ resource }) => resource.resourceType)
    ).toEqual(['MedicationDispense'])
  })

  it('adds no placeholder for a record the set holds by an identifier other than its key, and resolves to it', () => {
    const rows = rowsIn([
      sectionOf('people', [patientWith('pat-7', [{ system: HEALTH_CARD_SYSTEM, value: '1234' }])]),
      sectionOf('results', [observationOn({ ...byHealthCard('1234'), display: 'Tyra Banks' })]),
    ])

    expect(rows.map(({ resource }) => resource.resourceType)).toEqual(['Patient', 'Observation'])
    expect(subjectOf(rows[1]?.resource)).toBe(`Patient/${rows[0]?.resource.id}`)
  })

  it('places the placeholders in a section of their own, last, in the order first named', () => {
    const rows = rowsIn([
      sectionOf('people', [patient('pat-7')]),
      sectionOf('first', [prescriptionBy('rx-1', byName('Dr. A Smith'))]),
      sectionOf('second', [
        prescriptionBy('rx-2', byName('Dr. B Jones')),
        prescriptionBy('rx-3', byName('Dr. A Smith')),
      ]),
    ])

    expect(rows.map(({ section, resource }) => [section, resource.resourceType])).toEqual([
      ['people', 'Patient'],
      ['first', 'MedicationRequest'],
      ['second', 'MedicationRequest'],
      ['second', 'MedicationRequest'],
      ['Implied records', 'Practitioner'],
      ['Implied records', 'Practitioner'],
    ])
    expect(practitionersIn(rows).map(({ name }) => name[0]?.text)).toEqual([
      'Dr. A Smith',
      'Dr. B Jones',
    ])
  })

  it('builds a placeholder from the first reference to name it with a display', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        prescriptionBy('rx-1', byName('Dr. A Smith', null)),
        prescriptionBy('rx-2', byName('Dr. A Smith', 'DR A SMITH')),
        prescriptionBy('rx-3', byName('Dr. A Smith', 'Dr. Adam Smith')),
      ]),
    ])

    const placeholderRow = rows.find(({ isPlaceholder }) => isPlaceholder)
    expect([
      placeholderRow?.importerAssignedKey,
      practitionersIn(rows).map(({ name }) => name[0]?.text),
    ]).toEqual([
      `${KEY_PREFIX}prescriptions:1#implied:Practitioner|${NAME_SYSTEM}|Dr. A Smith`,
      ['DR A SMITH'],
    ])
  })

  it('marks each placeholder row a placeholder and no decoded row', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [patient('pat-7'), prescriptionBy('rx-1', byName('Dr. A Smith'))]),
    ])

    expect(
      rows.map(({ section, isPlaceholder, resource }) => [
        section,
        isPlaceholder,
        resource.resourceType,
      ])
    ).toEqual([
      ['prescriptions', false, 'Patient'],
      ['prescriptions', false, 'MedicationRequest'],
      ['Implied records', true, 'Practitioner'],
    ])
  })

  it('adds no section when the references call for no placeholder', () => {
    const adopted = Effect.runSync(
      DecodedFileSet.adopt(
        fileSetOf([sectionOf('people', [patient('pat-7')])]),
        KEY_PREFIX,
        countingMinter()
      )
    )

    expect(adopted.sectionedList.sections.map(({ title }) => title)).toEqual(['people'])
  })

  it('places the placeholders before adoption, detached and marked as placeholders, in their own section last', () => {
    // Arrange
    const sections = [sectionOf('prescriptions', [prescriptionBy('rx-1', byName('Dr. A Smith'))])]

    // Act
    const placed = Effect.runSync(
      DecodedFileSet.placedRecordsOf(SectionedList.make(sections), countingMinter())
    )

    // Assert
    expect(
      placed.sections.flatMap(({ title, rows }) =>
        rows.map(({ record, isPlaceholder }) => [title, isPlaceholder, record.resource.id])
      )
    ).toEqual([
      ['prescriptions', false, null],
      ['Implied records', true, null],
    ])
  })

  it('property: adds one placeholder per distinct provider named, and resolves every reference to one', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('Dr. A Smith', 'Dr. B Jones', 'Dr. C Lee'), {
          minLength: 1,
          maxLength: 6,
        }),
        (names) => {
          const rows = rowsIn([
            sectionOf(
              'prescriptions',
              names.map((name, index) => prescriptionBy(`rx-${index}`, byName(name)))
            ),
          ])
          const practitionerIds = new Set(practitionersIn(rows).map(({ id }) => id))

          expect(practitionerIds.size).toBe(new Set(names).size)
          for (const { resource } of rows) {
            if (resource.resourceType !== 'MedicationRequest') continue
            expect([...practitionerIds].map((id) => `Practitioner/${id}`)).toContain(
              resource.requester?.reference
            )
          }
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('DecodedFileSet.writtenReferenceTitle', () => {
  it('names a keyed record by the reference Place writes it under', () => {
    const [section] = Effect.runSync(
      DecodedFileSet.adopt(fileSetOf([sectionOf('people', [patient('pat-7')])]), KEY_PREFIX)
    ).sectionedList.sections
    expect(section?.rows.map(({ title }) => title)).toEqual([
      `Patient/${localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-7')}`,
    ])
  })

  it('names a keyless record by its type and its importer-assigned key, which a re-decode keeps', () => {
    const [section] = Effect.runSync(
      DecodedFileSet.adopt(
        fileSetOf([sectionOf('people', [patient(null)])]),
        KEY_PREFIX,
        countingMinter()
      )
    ).sectionedList.sections
    expect(section?.rows.map(({ title, resource }) => [title, resource.id])).toEqual([
      [`Patient (${KEY_PREFIX}people:0)`, 'minted-1'],
    ])
  })
})

describe('DecodedFileSet.adopt, importer-assigned keys', () => {
  it('keys each row by the key prefix before its local key', () => {
    const [section] = Effect.runSync(
      DecodedFileSet.adopt(
        fileSetOf([sectionOf('people', [patient('pat-7'), patient(null)])]),
        KEY_PREFIX
      )
    ).sectionedList.sections
    expect(section?.rows.map(({ importerAssignedKey }) => importerAssignedKey)).toEqual([
      '0:a.har/people:0',
      '0:a.har/people:1',
    ])
  })
})

/** The source's Binary `id`, detached: keyless. */
const binary = (id: string): DetachedResource.Type =>
  detachTest(decodeBinary({ resourceType: 'Binary', id, contentType: 'application/pdf' }))

/** The source's URL for its Binary `id`, which a read of it gives the record as its source URL. */
const binaryUrl = (id: string): string => `${BASE_URL}/Binary/${id}`

/** A section of `resource` alone, under the local key `<title>:0`, served at `sourceUrl`. */
const servedSectionOf = (
  title: string,
  resource: DetachedResource.Type,
  sourceUrl: string
): Section.Type<FileSetRecord.Type> =>
  Section.make(title, [
    { localKey: `${title}:0`, resource, sourceUrl: Option.some(new URL(sourceUrl)) },
  ])

/** A DocumentReference whose attachment `url` and `context.related` both spell `literal`. */
const documentNaming = (literal: string): DetachedResource.Type =>
  detachTest(
    decodeDocumentReference({
      resourceType: 'DocumentReference',
      id: 'doc-1',
      status: 'current',
      content: [{ attachment: { contentType: 'application/pdf', url: literal } }],
      context: { related: [{ reference: literal }] },
    })
  )

/** The attachment `url` and the `context.related` reference of a {@link documentNaming} document. */
const binaryLinksOf = (resource: FhirResourceWithId | undefined): readonly (string | null)[] =>
  resource?.resourceType === 'DocumentReference'
    ? [resource.content[0]?.attachment.url ?? null, resource.context?.related[0]?.reference ?? null]
    : []

// As a FHIR server resolves a transaction bundle's literal references to an
// entry with no identifier by the entry's `fullUrl`.
describe('DecodedFileSet.adopt, a Binary named by its source URL', () => {
  it('resolves an attachment URL and a reference to the Binary of the set to its minted id', () => {
    const [document, stored] = adoptedIn([
      sectionOf('documents', [documentNaming('Binary/bin-1')]),
      servedSectionOf('binaries', binary('bin-1'), binaryUrl('bin-1')),
    ])
    expect(stored?.id).toBe('minted-1')
    expect(binaryLinksOf(document)).toEqual(['Binary/minted-1', 'Binary/minted-1'])
  })

  it('writes a reference to a Binary the set does not hold as the source URL for it', () => {
    const [document] = adoptedIn([
      sectionOf('documents', [documentNaming('Binary/bin-2')]),
      servedSectionOf('binaries', binary('bin-1'), binaryUrl('bin-1')),
    ])
    expect(binaryLinksOf(document)).toEqual([binaryUrl('bin-2'), binaryUrl('bin-2')])
  })

  it('names nothing by a keyless record with no source URL', () => {
    const [document] = adoptedIn([
      sectionOf('documents', [documentNaming('Binary/bin-1')]),
      sectionOf('binaries', [binary('bin-1')]),
    ])
    expect(binaryLinksOf(document)).toEqual([binaryUrl('bin-1'), binaryUrl('bin-1')])
  })

  // A keyed record is named by its identifiers alone. The subject is a URL
  // detach leaves literal (another server's), so only a source URL entry
  // could resolve it.
  it('names nothing by a keyed record, whatever its source URL', () => {
    const elsewhere = 'https://elsewhere.example/fhir/Patient/pat-1'
    const [observation] = adoptedIn([
      sectionOf('results', [observationOn({ reference: elsewhere })]),
      servedSectionOf('people', patient('pat-2'), elsewhere),
    ])
    expect(subjectOf(observation)).toBe(elsewhere)
  })
})
