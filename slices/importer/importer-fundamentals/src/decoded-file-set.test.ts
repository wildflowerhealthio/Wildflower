import {
  type IdentifierAndReference,
  type ReferenceType,
  withForbiddenId,
} from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  Binary,
  LogicalReference,
  MedicationDispense,
  MedicationRequest,
  Observation,
  Patient,
  type FhirResourceWithoutId,
  type ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as DecodedFileSet from './decoded-file-set.ts'
import type * as DecodedRecord from './decoded-record.ts'
import type * as PickedFile from './picked-file.ts'
import * as Section from './section.ts'
import * as SectionedList from './sectioned-list.ts'

/**
 * Covers Place's half of a decoded set: placing every section's detached
 * records (provisional ids, implied records, a dispense's subject), every
 * reference as decoded.
 */

const BASE_URL = 'https://source.example/fhir'

/**
 * The key the source at {@link BASE_URL} gives its record `id` of
 * `resourceType`: the id, in the system of its type.
 */
const sourceKey = (
  resourceType: ResourceType.Type,
  id: string
): IdentifierAndReference.QualifiedIdentifierEncoded => ({
  system: `${BASE_URL}/${resourceType}`,
  value: id,
})

/**
 * A logical reference wire to the source's record `id` of `resourceType`, by
 * its {@link sourceKey}; spread into a plain object, as the wires here are.
 */
const referenceToSourceRecord = (
  resourceType: ResourceType.Type,
  id: string
): Record<string, unknown> => ({
  ...LogicalReference.makeEncodedReference(resourceType, sourceKey(resourceType, id)),
})

const decodePatient = Schema.decodeUnknownSync(withForbiddenId(Patient.Schema))
const decodeObservation = Schema.decodeUnknownSync(withForbiddenId(Observation.Schema))
const decodeBinary = Schema.decodeUnknownSync(withForbiddenId(Binary.Schema))

/** The Patient with `id` on the source, keyed by it; keyless when the source gave it none. */
const patient = (id: string | null): FhirResourceWithoutId =>
  decodePatient({
    resourceType: 'Patient',
    identifier: id === null ? [] : [sourceKey('Patient', id)],
  })

/** The Patient with `id` on the source, carrying `identifier` behind the key its id gives it. */
const patientWith = (
  id: string,
  identifier: readonly Record<string, unknown>[]
): FhirResourceWithoutId =>
  decodePatient({
    resourceType: 'Patient',
    identifier: [sourceKey('Patient', id), ...identifier],
  })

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

const observationOn = (subject: Record<string, unknown>): FhirResourceWithoutId =>
  decodeObservation({
    resourceType: 'Observation',
    identifier: [sourceKey('Observation', 'obs-1')],
    status: 'final',
    code: { text: 'Weight' },
    subject,
  })

/** A section of `resources`, each under a file-set-scoped key that is its position. */
const sectionOf = (
  title: string,
  resources: readonly FhirResourceWithoutId[]
): Section.Type<DecodedRecord.Type> =>
  Section.make(
    title,
    resources.map((resource, index) => ({
      fileSetScopedKey: `${title}:${index}`,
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
): readonly FhirResourceWithoutId[] =>
  recordsWithProvisionalIdsIn(sections).map(({ resource }) => resource)

describe('DecodedFileSet.recordsWithProvisionalIdsOf, provisional ids', () => {
  it('gives a keyed record the id its key derives', () => {
    const [placed] = recordsWithProvisionalIdsIn([sectionOf('people', [patient('pat-7')])])
    expect(placed?.provisionalId).toEqual({
      _tag: 'Derived',
      id: localResourceId(`${BASE_URL}/Patient`, 'Patient', 'pat-7'),
    })
  })

  it('gives each keyless record an id the injected minter mints, in review order', () => {
    const binary = decodeBinary({ resourceType: 'Binary', contentType: 'text/plain' })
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
  const decodeRequest = Schema.decodeUnknownSync(withForbiddenId(MedicationRequest.Schema))
  const decodeDispense = Schema.decodeUnknownSync(withForbiddenId(MedicationDispense.Schema))

  const RX_NUMBER_SYSTEM = 'https://pharmacy.example/rx-number'

  /**
   * The prescription `id` on the source, for the Patient `patientId`, carrying
   * `identifier` behind the key its id gives it.
   */
  const prescriptionFor = (
    id: string,
    patientId: string,
    identifier: readonly Record<string, unknown>[] = []
  ): FhirResourceWithoutId =>
    decodeRequest({
      resourceType: 'MedicationRequest',
      identifier: [sourceKey('MedicationRequest', id), ...identifier],
      status: 'active',
      intent: 'order',
      medicationCodeableConcept: { text: 'Amoxicillin' },
      subject: referenceToSourceRecord('Patient', patientId),
    })

  /**
   * A fill of `prescriptions`, each a prescription's id on the source or a
   * reference wire to it, on `subject` when it has one.
   */
  const dispenseOf = (
    subject: Record<string, unknown> | null,
    prescriptions: readonly (string | Record<string, unknown>)[]
  ): FhirResourceWithoutId =>
    decodeDispense({
      resourceType: 'MedicationDispense',
      identifier: [sourceKey('MedicationDispense', 'fill-1')],
      status: 'completed',
      medicationCodeableConcept: { text: 'Amoxicillin' },
      ...(subject === null ? {} : { subject }),
      authorizingPrescription: prescriptions.map((prescription) =>
        typeof prescription === 'string'
          ? referenceToSourceRecord('MedicationRequest', prescription)
          : prescription
      ),
    })

  /** The placed dispense and the Patient its prescription `rx-7` is for, read out of `records`. */
  const placedFill = (
    records: readonly FhirResourceWithoutId[]
  ): {
    readonly dispense: FhirResourceWithoutId | undefined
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
    dispense: FhirResourceWithoutId | undefined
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
      name: 'one of two records of its prescription names no Patient of the set',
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
      name: 'the records of its prescription name different Patients',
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
    // A logical reference by the source's id, which no record of the set is
    // keyed by.
    {
      name: 'a Patient of the source the set does not hold',
      subject: referenceToSourceRecord('Patient', '123'),
    },
    // A decoder writing its records detached may keep a literal `Patient/<id>`.
    {
      name: 'a Patient the set does not hold, by a literal',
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

  it('keeps a subject naming a Patient of the set as the source wrote it', () => {
    const { dispense } = placedFill([
      patient('pat-7'),
      patient('pat-8'),
      prescriptionFor('rx-7', 'pat-7'),
      dispenseOf(referenceToSourceRecord('Patient', 'pat-8'), ['rx-7']),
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
      placed.map(({ resource }) => ({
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

describe('DecodedFileSet.recordsWithProvisionalIdsOf, the implied records its references call for', () => {
  const decodeRequest = Schema.decodeUnknownSync(withForbiddenId(MedicationRequest.Schema))
  const decodeDispense = Schema.decodeUnknownSync(withForbiddenId(MedicationDispense.Schema))

  const NAME_SYSTEM = 'https://pharmacy.example/practitioner-name'

  /** A logical reference to the provider named `name` in {@link NAME_SYSTEM}, shown as `display`. */
  const byName = (name: string, display: string | null = name): Record<string, unknown> => ({
    type: 'Practitioner',
    identifier: { system: NAME_SYSTEM, value: name },
    ...(display === null ? {} : { display }),
  })

  /** The prescription `id` on the source, for `pat-7`, requested by `requester`. */
  const prescriptionBy = (id: string, requester: Record<string, unknown>): FhirResourceWithoutId =>
    decodeRequest({
      resourceType: 'MedicationRequest',
      identifier: [sourceKey('MedicationRequest', id)],
      status: 'active',
      intent: 'order',
      medicationCodeableConcept: { text: 'Amoxicillin' },
      subject: referenceToSourceRecord('Patient', 'pat-7'),
      requester,
    })

  /** Every record of `sections` with its provisional id, beside its section's title. */
  const rowsIn = (
    sections: readonly Section.Type<DecodedRecord.Type>[]
  ): readonly (DecodedFileSet.RecordWithProvisionalId & { readonly section: string })[] =>
    sectionsWithProvisionalIdsIn(sections).sections.flatMap(({ title, rows }) =>
      rows.map((placed) => ({ ...placed, section: title }))
    )

  const requesterOf = (
    resource: FhirResourceWithoutId | undefined
  ): ReferenceType | null | undefined =>
    resource?.resourceType === 'MedicationRequest' ? resource.requester : undefined

  const practitionersIn = (
    rows: readonly { readonly resource: FhirResourceWithoutId }[]
  ): readonly Extract<FhirResourceWithoutId, { readonly resourceType: 'Practitioner' }>[] =>
    rows.flatMap(({ resource }) => (resource.resourceType === 'Practitioner' ? [resource] : []))

  it('adds one implied Practitioner for three prescriptions naming one provider, named by the display, each naming it by its key', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        patient('pat-7'),
        prescriptionBy('rx-1', byName('Dr. A Smith')),
        prescriptionBy('rx-2', byName('Dr. A Smith', 'DR A SMITH')),
        prescriptionBy('rx-3', byName('Dr. A Smith')),
      ]),
    ])

    const practitionerId = localResourceId(NAME_SYSTEM, 'Practitioner', 'Dr. A Smith')
    const [implied] = practitionersIn(rows)
    const impliedRow = rows.find(({ resource }) => resource.resourceType === 'Practitioner')
    expect(practitionersIn(rows)).toHaveLength(1)
    expect({
      identifier: implied?.identifier.map(({ system, value }) => [system?.href, value]),
      name: implied?.name.map(({ text, family, given }) => ({ text, family, given })),
    }).toEqual({
      identifier: [[NAME_SYSTEM, 'Dr. A Smith']],
      name: [{ text: 'Dr. A Smith', family: 'Smith', given: ['A'] }],
    })
    expect([impliedRow?.fileSetScopedKey, impliedRow?.provisionalId]).toEqual([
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

  it('adds an implied Practitioner a source names by its key and never gives, keyed by that key', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        prescriptionBy('rx-1', {
          ...referenceToSourceRecord('Practitioner', 'dr-9'),
          display: 'Dr. Jonathan Brown',
        }),
      ]),
    ])

    const [implied] = practitionersIn(rows)
    expect([
      implied?.identifier.map(({ system, value }) => [system?.href, value]),
      implied?.name.map(({ text }) => text),
    ]).toEqual([[[`${BASE_URL}/Practitioner`, 'dr-9']], ['Dr. Jonathan Brown']])
    expect(namingOf(requesterOf(rows[0]?.resource))).toEqual({
      reference: null,
      type: 'Practitioner',
      system: `${BASE_URL}/Practitioner`,
      value: 'dr-9',
    })
  })

  it('adds an implied Patient a reference names with a display, keyed by its identifier', () => {
    const rows = rowsIn([sectionOf('results', [observationOn(tyraByHealthCard)])])

    const [, impliedRow] = rows
    const implied = impliedRow?.resource
    expect(
      implied?.resourceType === 'Patient'
        ? {
            name: implied.name.map(({ text }) => text),
            id: impliedRow?.provisionalId.id,
            identifier: implied.identifier.map(({ system, value }) => [system?.href, value]),
          }
        : implied
    ).toEqual({
      name: ['Tyra Banks'],
      id: localResourceId(HEALTH_CARD_SYSTEM, 'Patient', '1234'),
      identifier: [[HEALTH_CARD_SYSTEM, '1234']],
    })
  })

  it('adds no implied record for a reference with no display, a literal one, or an untyped identifier', () => {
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

  it('adds no implied record for a type whose record needs more than a reference says, or one fhir-r4 does not model', () => {
    const fill = decodeDispense({
      resourceType: 'MedicationDispense',
      identifier: [sourceKey('MedicationDispense', 'fill-1')],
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

    expect(
      rowsIn([sectionOf('fills', [fill])]).map(({ resource }) => resource.resourceType)
    ).toEqual(['MedicationDispense'])
  })

  it('adds no implied record for a record the set holds by an identifier other than its key', () => {
    const rows = rowsIn([
      sectionOf('people', [patientWith('pat-7', [{ system: HEALTH_CARD_SYSTEM, value: '1234' }])]),
      sectionOf('results', [observationOn(tyraByHealthCard)]),
    ])

    expect(rows.map(({ resource }) => resource.resourceType)).toEqual(['Patient', 'Observation'])
  })

  it('places the implied records in a section of their own, last, in the order first named', () => {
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

  it('builds an implied record from the first reference to name it with a display', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [
        prescriptionBy('rx-1', byName('Dr. A Smith', null)),
        prescriptionBy('rx-2', byName('Dr. A Smith', 'DR A SMITH')),
        prescriptionBy('rx-3', byName('Dr. A Smith', 'Dr. Adam Smith')),
      ]),
    ])

    const impliedRow = rows.find(({ isImplied }) => isImplied)
    expect([
      impliedRow?.fileSetScopedKey,
      practitionersIn(rows).map(({ name }) => name[0]?.text),
    ]).toEqual([
      `prescriptions:1#placeholder:Practitioner|${NAME_SYSTEM}|Dr. A Smith`,
      ['DR A SMITH'],
    ])
  })

  it('marks each implied record implied and no decoded record', () => {
    const rows = rowsIn([
      sectionOf('prescriptions', [patient('pat-7'), prescriptionBy('rx-1', byName('Dr. A Smith'))]),
    ])

    expect(
      rows.map(({ section, isImplied, resource }) => [section, isImplied, resource.resourceType])
    ).toEqual([
      ['prescriptions', false, 'Patient'],
      ['prescriptions', false, 'MedicationRequest'],
      ['Implied records', true, 'Practitioner'],
    ])
  })

  it('adds no section when the references call for no implied record', () => {
    const placed = sectionsWithProvisionalIdsIn([sectionOf('people', [patient('pat-7')])])

    expect(placed.sections.map(({ title }) => title)).toEqual(['people'])
  })

  it('places the implied records detached and marked implied, in their own section last', () => {
    // Arrange
    const sections = [sectionOf('prescriptions', [prescriptionBy('rx-1', byName('Dr. A Smith'))])]

    // Act
    const placed = Effect.runSync(
      DecodedFileSet.recordsWithProvisionalIdsOf(SectionedList.make(sections), countingMinter())
    )

    // Assert
    expect(
      placed.sections.flatMap(({ title, rows }) =>
        rows.map(({ resource, isImplied }) => [title, isImplied, resource.id])
      )
    ).toEqual([
      ['prescriptions', false, null],
      ['Implied records', true, null],
    ])
  })

  it('property: adds one implied record per distinct provider named, and every reference names one by its key', () => {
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
