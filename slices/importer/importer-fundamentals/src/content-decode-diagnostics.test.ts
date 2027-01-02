import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  FhirResourceSchema,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { ContentDecodeDiagnostics, DecodedRecord, DecodedResource } from './index.ts'

/**
 * Covers each content question's answer from a file set's resources: what
 * each looks at, and the word each thing is counted under.
 */

const decodeDetached = Schema.decodeUnknownSync(withForbiddenId(FhirResourceSchema))

const PHARMACY = 'https://pharmacy.example/id'

type Answers = Readonly<Record<string, readonly (readonly [string, number])[]>>

/** Each content question's id beside its answer's counts, from `records`. */
const answersOfRecords = (records: readonly DecodedRecord.Type[]): Answers =>
  Object.fromEntries(
    ContentDecodeDiagnostics.questions.map((question) => {
      const { id, answer } = DecodeDiagnosticQuestion.ask(question, records)
      return [id, [...answer]]
    })
  )

/**
 * `resource` as the record at `fileSetScopedKey`, served at `sourceUrl`, its
 * source record id its first identifier, as a pharmacy lists its own id first.
 */
const recordOf = (
  fileSetScopedKey: string,
  resource: FhirResourceWithoutId,
  sourceUrl: Option.Option<URL> = Option.none()
): DecodedRecord.Type => ({
  fileSetScopedKey,
  resource,
  sourceUrl,
  sourceRecordId: DecodedResource.firstIdentifierOf(resource),
})

/** {@link answersOfRecords} of `resources`, each under its position, none served at a URL. */
const answersOf = (resources: readonly FhirResourceWithoutId[]): Answers =>
  answersOfRecords(resources.map((resource, index) => recordOf(`${index}`, resource)))

const patient = decodeDetached({
  resourceType: 'Patient',
  identifier: [{ system: `${PHARMACY}/patient`, value: 'p-1' }],
})

/** A prescription keyed in the files, with an out-of-order period, a validity period and a contained medication nothing names. */
const prescription = decodeDetached({
  resourceType: 'MedicationRequest',
  identifier: [{ system: `${PHARMACY}/rx`, value: 'rx-1' }],
  status: 'active',
  intent: 'order',
  subject: { type: 'Patient', identifier: { system: `${PHARMACY}/patient`, value: 'p-1' } },
  medicationCodeableConcept: { text: 'Amoxicillin' },
  authoredOn: '2026-03-01T09:00:00Z',
  contained: [{ resourceType: 'Medication', id: 'unread' }],
  priorPrescription: {
    type: 'MedicationRequest',
    identifier: { system: `${PHARMACY}/rx`, value: 'rx-0' },
  },
  dispenseRequest: {
    validityPeriod: { start: '2026-03-01', end: '2027-03-01' },
    expectedSupplyDuration: { value: 30, unit: 'days' },
  },
  dosageInstruction: [
    {
      timing: { repeat: { boundsPeriod: { start: '2026-04-01', end: '2026-03-01' } } },
      doseAndRate: [
        { doseQuantity: { value: 1, code: 'TAB', system: 'http://terminology.hl7.org/x' } },
      ],
    },
  ],
})

/** A fill naming the prescription above, with no medication, handed over before it was prepared, and dated in 1850. */
const fill = decodeDetached({
  resourceType: 'MedicationDispense',
  status: 'unknown',
  subject: { type: 'Patient', identifier: { system: `${PHARMACY}/patient`, value: 'p-1' } },
  authorizingPrescription: [
    { type: 'MedicationRequest', identifier: { system: `${PHARMACY}/rx`, value: 'rx-1' } },
  ],
  location: { reference: 'https://pharmacy.example/stores/1042', display: 'Main St' },
  quantity: { value: 30, code: 'TAB' },
  whenPrepared: '2026-03-02T10:00:00Z',
  whenHandedOver: '2026-03-02T09:00:00Z',
  note: [{ text: 'old', time: '1850-01-01T00:00:00Z' }],
})

/** A result with an empty reference range and both a value and a reason for none, naming no patient. */
const result = decodeDetached({
  resourceType: 'Observation',
  status: 'final',
  code: { text: 'Glucose' },
  valueQuantity: { value: 5.4, unit: 'mmol/L' },
  dataAbsentReason: { text: 'Not performed' },
  referenceRange: [{}],
})

describe('ContentDecodeDiagnostics.questions', () => {
  it('answers every content question from a file set’s resources', () => {
    expect(answersOf([patient, prescription, fill, result])).toEqual({
      'content/periods-start-before-they-end': [
        ['yes', 1],
        ['no', 1],
      ],
      'content/fills-are-prepared-before-handed-over': [['no', 1]],
      'content/contained-resources-are-referenced': [['no', 1]],
      'content/quantity-codes-have-a-system': [
        ['yes', 1],
        ['no', 2],
      ],
      'content/prescriptions-and-fills-name-a-medication': [
        ['yes', 1],
        ['no', 1],
      ],
      'content/results-are-well-formed': [['no', 1]],
      'content/date-times-are-plausible': [
        ['yes', 7],
        ['no', 1],
      ],
      'content/clinical-records-naming-a-patient': [
        ['yes', 2],
        ['no', 1],
      ],
      'content/references-to-absent-records': [
        ['in the files', 3],
        ['MedicationRequest.priorPrescription', 1],
        ['MedicationDispense.location', 1],
      ],
      'content/patients-in-a-file-set': [['one', 1]],
    })
  })

  it('looks at nothing in a file set of no resources, but for counting its patients', () => {
    expect(answersOf([])).toEqual({
      'content/periods-start-before-they-end': [],
      'content/fills-are-prepared-before-handed-over': [],
      'content/contained-resources-are-referenced': [],
      'content/quantity-codes-have-a-system': [],
      'content/prescriptions-and-fills-name-a-medication': [],
      'content/results-are-well-formed': [],
      'content/date-times-are-plausible': [],
      'content/clinical-records-naming-a-patient': [],
      'content/references-to-absent-records': [],
      'content/patients-in-a-file-set': [['none', 1]],
    })
  })

  it('counts a reference to the URL a record of the files was served at as in the files', () => {
    const SCAN_URL = 'https://ehr.example/fhir/Binary/scan-1'
    const scan = decodeDetached({ resourceType: 'Binary', contentType: 'text/plain', data: 'aGk=' })
    const derivedFromScan = decodeDetached({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Glucose' },
      derivedFrom: [{ reference: SCAN_URL }],
    })
    const absentRecordsWith = (sourceUrl: Option.Option<URL>): Answers[string] | undefined =>
      answersOfRecords([recordOf('scan', scan, sourceUrl), recordOf('glucose', derivedFromScan)])[
        'content/references-to-absent-records'
      ]

    expect(absentRecordsWith(Option.some(new URL(SCAN_URL)))).toEqual([['in the files', 1]])
    expect(absentRecordsWith(Option.none())).toEqual([['Observation.derivedFrom', 1]])
  })

  it('counts a reference by the file-set-scoped literal of a record of the files as in the files', () => {
    const nameless = decodeDetached({ resourceType: 'Patient', name: [{ text: 'A' }] })
    const onNameless = decodeDetached({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Glucose' },
      subject: { reference: DecodedRecord.literalTo('patient'), type: 'Patient' },
    })
    expect(
      answersOfRecords([recordOf('patient', nameless), recordOf('glucose', onNameless)])[
        'content/references-to-absent-records'
      ]
    ).toEqual([['in the files', 1]])
  })

  it('counts a reference by an identifier with no type or system, as Shoppers names a prior prescription, and none by a display alone', () => {
    const renewed = decodeDetached({
      resourceType: 'MedicationRequest',
      status: 'active',
      intent: 'order',
      subject: { display: 'A' },
      priorPrescription: { identifier: { type: { text: 'Prescription number' }, value: '123' } },
    })
    expect(answersOf([renewed])['content/references-to-absent-records']).toEqual([
      ['MedicationRequest.priorPrescription', 1],
    ])
  })

  it('counts a patient’s and a practitioner’s birth date among the dates', () => {
    const born = (resourceType: string, birthDate: string): FhirResourceWithoutId =>
      decodeDetached({ resourceType, birthDate })
    expect(
      answersOf([
        born('Patient', '0001-01-01'),
        born('Patient', '1900-01-01'),
        born('Practitioner', '1899-12-31'),
      ])['content/date-times-are-plausible']
    ).toEqual([
      ['yes', 1],
      ['no', 2],
    ])
  })

  it('counts a result with an empty reference range on a component as not well formed', () => {
    const bloodPressure = decodeDetached({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Blood pressure' },
      component: [{ code: { text: 'Systolic' }, referenceRange: [{}] }],
    })
    expect(answersOf([bloodPressure])['content/results-are-well-formed']).toEqual([['no', 1]])
  })

  it('counts patients with one source record id as one, and each patient with none apart', () => {
    const nameless = decodeDetached({ resourceType: 'Patient', name: [{ text: 'A' }] })
    const byCard = (fileSetScopedKey: string): DecodedRecord.Type => ({
      ...recordOf(fileSetScopedKey, patient),
      sourceRecordId: Option.none(),
    })
    expect([
      answersOf([patient, patient])['content/patients-in-a-file-set'],
      answersOf([patient, nameless])['content/patients-in-a-file-set'],
      answersOfRecords([byCard('tyra'), byCard('tyrone')])['content/patients-in-a-file-set'],
    ]).toEqual([[['one', 1]], [['several', 1]], [['several', 1]]])
  })
})
