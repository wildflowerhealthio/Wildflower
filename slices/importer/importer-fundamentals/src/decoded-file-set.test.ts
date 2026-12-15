import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  Binary,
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
import type * as DecodedRecord from './decoded-record.ts'
import type * as PickedFile from './picked-file.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * Covers Place's half of a decoded set: placing every section's detached
 * records (provisional ids, placeholders, a dispense's subject), every
 * reference as decoded.
 */

const BASE_URL = 'https://source.example/fhir'

const detachTest = DetachedResource.fromServerRecord(BASE_URL)

const decodePatient = Schema.decodeUnknownSync(Patient.Schema)
const decodeObservation = Schema.decodeUnknownSync(Observation.Schema)
const decodeBinary = Schema.decodeUnknownSync(Binary.Schema)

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

/** A logical reference to the Patient carrying the health card number `1234`, shown as Tyra Banks. */
const tyraByHealthCard = { ...byHealthCard('1234'), display: 'Tyra Banks' }

/**
 * What `reference` names its record by, as the decode wrote it: its literal,
 * its type, and its identifier's system and value.
 */
const namingOf = (reference: ReferenceType | null | undefined): object => ({
  reference: reference?.reference ?? null,
  type: reference?.type ?? null,
  system: reference?.identifier?.system?.href ?? null,
  value: reference?.identifier?.value ?? null,
})

/** How a detached reference names the source's Patient `id`: by the key its id gives it. */
const namingSourcePatient = (id: string): object => ({
  reference: null,
  type: 'Patient',
  system: `${BASE_URL}/Patient`,
  value: id,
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
): Section.Type<DecodedRecord.Type> =>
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

/** The file set of `sections`, read from {@link PICKED_FILE}, with no notes. */
const fileSetOf = (sections: readonly Section.Type<DecodedRecord.Type>[]): DecodedFileSet.Type => ({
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

/**
 * The records of the set of `sections` with their provisional ids, read from {@link PICKED_FILE}:
 * each beside its provisional id, keyless ids counted.
 */
const sectionsWithProvisionalIdsIn = (
  sections: readonly Section.Type<DecodedRecord.Type>[]
): SectionedList.Type<DecodedFileSet.RecordWithProvisionalId> =>
  Effect.runSync(
    DecodedFileSet.recordsWithProvisionalIdsOf(fileSetOf(sections).sectionedList, countingMinter())
  )

/** The records of the set of `sections` with their provisional ids, in order. */
const recordsWithProvisionalIdsIn = (
  sections: readonly Section.Type<DecodedRecord.Type>[]
): readonly DecodedFileSet.RecordWithProvisionalId[] =>
  SectionedList.rows(sectionsWithProvisionalIdsIn(sections))

/** The resources of the records of the set of `sections`, detached, in order. */
const resourcesIn = (
  sections: readonly Section.Type<DecodedRecord.Type>[]
): readonly DetachedResource.Type[] =>
  recordsWithProvisionalIdsIn(sections).map(({ record }) => record.resource)

describe('DecodedFileSet.recordsWithProvisionalIdsOf, provisional ids', () => {
  it('gives a keyed record the id its key derives', () => {
    const [placed] = recordsWithProvisionalIdsIn([sectionOf('people', [patient('pat-7')])])
    expect(placed?.provisionalId).toEqual({
      _tag: 'Derived',
      id: localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-7'),
    })
  })

  it('gives each keyless record an id the injected minter mints, in review order', () => {
    const binary = detachTest(decodeBinary({ resourceType: 'Binary', contentType: 'text/plain' }))
    expect(
      recordsWithProvisionalIdsIn([sectionOf('a', [patient(null)]), sectionOf('b', [binary])]).map(
        ({ provisionalId }) => provisionalId
      )
    ).toEqual([
      { _tag: 'Minted', id: 'minted-1' },
      { _tag: 'Minted', id: 'minted-2' },
    ])
  })
})

describe("DecodedFileSet.recordsWithProvisionalIdsOf, a dispense's subject and its prescription's", () => {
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

  /** The placed dispense and the Patient its prescription `rx-7` is for, read out of `records`. */
  const placedFill = (
    records: readonly DetachedResource.Type[]
  ): {
    readonly dispense: DetachedResource.Type | undefined
    readonly onPrescription: ReferenceType | null | undefined
  } => {
    const placed = resourcesIn([sectionOf('records', records)])
    const request = placed.find(({ resourceType }) => resourceType === 'MedicationRequest')
    return {
      dispense: placed.find(({ resourceType }) => resourceType === 'MedicationDispense'),
      onPrescription: request?.resourceType === 'MedicationRequest' ? request.subject : undefined,
    }
  }

  const subjectOfDispense = (
    dispense: DetachedResource.Type | undefined
  ): ReferenceType | null | undefined =>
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
      const { dispense, onPrescription } = placedFill(records)
      expect(subjectOfDispense(dispense)).toEqual(onPrescription)
      expect(namingOf(onPrescription)).toEqual(namingSourcePatient('pat-7'))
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
    const { dispense } = placedFill(records)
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
    const { dispense } = placedFill([patient('pat-7'), prescriptionFor('rx-7', 'pat-7'), fill])
    expect(subjectOfDispense(dispense)).toEqual(
      fill.resourceType === 'MedicationDispense' ? fill.subject : undefined
    )
  })

  it('keeps a subject naming a Patient by an identifier two Patients of the set share', () => {
    const fill = dispenseOf(byHealthCard('1111'), ['rx-7'])
    const { dispense } = placedFill([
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
    const { dispense } = placedFill([
      patient('pat-7'),
      prescriptionFor('rx-7', 'pat-7'),
      fill.resourceType === 'MedicationDispense' ? { ...fill, subject } : fill,
    ])
    expect(subjectOfDispense(dispense)).toEqual(subject)
  })

  it('keeps a subject naming a Patient of the set as the source wrote it', () => {
    const { dispense } = placedFill([
      patient('pat-7'),
      patient('pat-8'),
      prescriptionFor('rx-7', 'pat-7'),
      dispenseOf({ reference: 'Patient/pat-8' }, ['rx-7']),
    ])
    expect(namingOf(subjectOfDispense(dispense))).toEqual(namingSourcePatient('pat-8'))
  })

  it('files the dispense on its prescription’s subject as it places it, every record still detached', () => {
    // Arrange
    const prescription = prescriptionFor('rx-7', 'pat-7')
    const records = [patient('pat-7'), prescription, dispenseOf(null, ['rx-7'])]

    // Act
    const placed = SectionedList.rows(
      Effect.runSync(
        DecodedFileSet.recordsWithProvisionalIdsOf(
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

describe('DecodedFileSet.recordsWithProvisionalIdsOf, the placeholders its references call for', () => {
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

  /** Every record of `sections` with its provisional id, its resource detached, with its section's title. */
  const rowsIn = (
    sections: readonly Section.Type<DecodedRecord.Type>[]
  ): readonly (DecodedFileSet.RecordWithProvisionalId & {
    readonly section: string
    readonly resource: DetachedResource.Type
  })[] =>
    sectionsWithProvisionalIdsIn(sections).sections.flatMap(({ title, rows }) =>
      rows.map((placed) => ({ ...placed, section: title, resource: placed.record.resource }))
    )

  const requesterOf = (
    resource: DetachedResource.Type | undefined
  ): ReferenceType | null | undefined =>
    resource?.resourceType === 'MedicationRequest' ? resource.requester : undefined

  const practitionersIn = (
    rows: readonly { readonly resource: DetachedResource.Type }[]
  ): readonly Extract<DetachedResource.Type, { readonly resourceType: 'Practitioner' }>[] =>
    rows.flatMap(({ resource }) => (resource.resourceType === 'Practitioner' ? [resource] : []))

  it('adds one placeholder Practitioner for three prescriptions naming one provider, named by the display, each naming it by its key', () => {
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
    const placeholderRow = rows.find(({ resource }) => resource.resourceType === 'Practitioner')
    expect(practitionersIn(rows)).toHaveLength(1)
    expect({
      identifier: placeholder?.identifier.map(({ system, value }) => [system?.href, value]),
      name: placeholder?.name.map(({ text, family, given }) => ({ text, family, given })),
    }).toEqual({
      identifier: [[NAME_SYSTEM, 'Dr. A Smith']],
      name: [{ text: 'Dr. A Smith', family: 'Smith', given: ['A'] }],
    })
    expect([placeholderRow?.record.localKey, placeholderRow?.provisionalId]).toEqual([
      `prescriptions:1#placeholder:Practitioner|${NAME_SYSTEM}|Dr. A Smith`,
      { _tag: 'Derived', id: practitionerId },
    ])
    expect(
      rows.flatMap(({ resource }) =>
        resource.resourceType === 'MedicationRequest' && resource.requester !== null
          ? [[namingOf(resource.requester), resource.requester.display]]
          : []
      )
    ).toEqual(
      ['Dr. A Smith', 'DR A SMITH', 'Dr. A Smith'].map((display) => [
        { reference: null, type: 'Practitioner', system: NAME_SYSTEM, value: 'Dr. A Smith' },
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
    expect(namingOf(requesterOf(rows[0]?.resource))).toEqual({
      reference: null,
      type: 'Practitioner',
      system: `${BASE_URL}/Practitioner`,
      value: 'dr-9',
    })
  })

  it('adds a placeholder Patient a reference names with a display, keyed by its identifier', () => {
    const rows = rowsIn([sectionOf('results', [observationOn(tyraByHealthCard)])])

    const [, placeholderRow] = rows
    const placeholder = placeholderRow?.resource
    expect(
      placeholder?.resourceType === 'Patient'
        ? {
            name: placeholder.name.map(({ text }) => text),
            id: placeholderRow?.provisionalId.id,
            identifier: placeholder.identifier.map(({ system, value }) => [system?.href, value]),
          }
        : placeholder
    ).toEqual({
      name: ['Tyra Banks'],
      id: localResourceId(HEALTH_CARD_SYSTEM, 'Patient', '1234'),
      identifier: [[HEALTH_CARD_SYSTEM, '1234']],
    })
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

  it('adds no placeholder for a record the set holds by an identifier other than its key', () => {
    const rows = rowsIn([
      sectionOf('people', [patientWith('pat-7', [{ system: HEALTH_CARD_SYSTEM, value: '1234' }])]),
      sectionOf('results', [observationOn(tyraByHealthCard)]),
    ])

    expect(rows.map(({ resource }) => resource.resourceType)).toEqual(['Patient', 'Observation'])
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
      ['Placeholders', 'Practitioner'],
      ['Placeholders', 'Practitioner'],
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
      placeholderRow?.record.localKey,
      practitionersIn(rows).map(({ name }) => name[0]?.text),
    ]).toEqual([
      `prescriptions:1#placeholder:Practitioner|${NAME_SYSTEM}|Dr. A Smith`,
      ['DR A SMITH'],
    ])
  })

  it('marks each placeholder a placeholder and no decoded record', () => {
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
      ['Placeholders', true, 'Practitioner'],
    ])
  })

  it('adds no section when the references call for no placeholder', () => {
    const placed = sectionsWithProvisionalIdsIn([sectionOf('people', [patient('pat-7')])])

    expect(placed.sections.map(({ title }) => title)).toEqual(['people'])
  })

  it('places the placeholders detached and marked as placeholders, in their own section last', () => {
    // Arrange
    const sections = [sectionOf('prescriptions', [prescriptionBy('rx-1', byName('Dr. A Smith'))])]

    // Act
    const placed = Effect.runSync(
      DecodedFileSet.recordsWithProvisionalIdsOf(SectionedList.make(sections), countingMinter())
    )

    // Assert
    expect(
      placed.sections.flatMap(({ title, rows }) =>
        rows.map(({ record, isPlaceholder }) => [title, isPlaceholder, record.resource.id])
      )
    ).toEqual([
      ['prescriptions', false, null],
      ['Placeholders', true, null],
    ])
  })

  it('property: adds one placeholder per distinct provider named, and every reference names one by its key', () => {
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
          const practitionerKeys = practitionersIn(rows).map(({ identifier: [key] }) => key?.value)

          expect(new Set(practitionerKeys).size).toBe(new Set(names).size)
          for (const { resource } of rows) {
            if (resource.resourceType !== 'MedicationRequest') continue
            expect(resource.requester?.reference).toBeNull()
            expect(practitionerKeys).toContain(resource.requester?.identifier?.value)
          }
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
