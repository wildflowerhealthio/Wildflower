import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { summaryIfDescribed } from './describe-resource.ts'

/**
 * `summaryIfDescribed` is a pure per-type summariser: one example per FHIR
 * type pins the reviewer-facing summary line. The FHIR schemas here allow
 * every summary field to be absent, so a type also asserts there is no
 * summary when nothing survives — the summary is never empty.
 */

/** A resource as a decode hands it to the plan. */
const decoded = Schema.decodeUnknownSync(FhirResourceSchema)

/** `resource`'s summary as a reader in Toronto sees it. */
const summaryOf = (resource: FhirResource): Option.Option<string> =>
  summaryIfDescribed(DateTime.zoneUnsafeMakeNamed('America/Toronto'), resource)

describe('summaryIfDescribed', () => {
  it('summarises a Patient by name and birthDate', () => {
    // Arrange
    const patient = {
      resourceType: 'Patient',
      id: 'pat-7',
      name: [{ given: ['Alice'], family: 'Jones' }],
      birthDate: '1990-01-01',
    }

    // Act
    const summary = summaryOf(decoded(patient))

    // Assert
    expect(summary).toEqual(Option.some('Alice Jones · 1990-01-01'))
  })

  it('summarises a Patient by the name they go by now, not a former one listed first', () => {
    // Arrange — which name wins is `fhir-r4`'s `HumanName.displayName` rule
    const patient = {
      resourceType: 'Patient',
      id: 'pat-8',
      name: [
        { use: 'old', given: ['Jane'], family: 'Smith' },
        { use: 'official', given: ['Jane'], family: 'Doe' },
      ],
    }

    // Act
    const summary = summaryOf(decoded(patient))

    // Assert
    expect(summary).toEqual(Option.some('Jane Doe'))
  })

  it('summarises a MedicationRequest by medication and status', () => {
    // Arrange
    const request = {
      resourceType: 'MedicationRequest',
      id: 'mr-1',
      status: 'active',
      intent: 'order',
      subject: { reference: 'Patient/pat-7' },
      medicationCodeableConcept: { coding: [{ display: 'Aspirin 81 mg' }] },
    }

    // Act
    const summary = summaryOf(decoded(request))

    // Assert
    expect(summary).toEqual(Option.some('Aspirin 81 mg · active'))
  })

  it('summarises a MedicationRequest and a MedicationDispense that name their drug by reference by its display', () => {
    // Arrange — as a pharmacy names the drug, by a reference to a contained Medication
    const medicationReference = { reference: '#med-1', display: 'Warfarin 4 mg tablet' }
    const request = {
      resourceType: 'MedicationRequest',
      id: 'mr-2',
      status: 'completed',
      intent: 'order',
      subject: { reference: 'Patient/pat-7' },
      medicationReference,
    }
    const dispense = {
      resourceType: 'MedicationDispense',
      id: 'md-2',
      status: 'completed',
      medicationReference,
    }

    // Act
    const summaries = [request, dispense].map((resource) => summaryOf(decoded(resource)))

    // Assert
    expect(summaries).toEqual([
      Option.some('Warfarin 4 mg tablet · completed'),
      Option.some('Warfarin 4 mg tablet · completed'),
    ])
  })

  it('summarises an Observation by code and value', () => {
    // Arrange
    const observation = {
      resourceType: 'Observation',
      id: 'obs-1',
      status: 'final',
      code: { text: 'Weight' },
      valueQuantity: { value: 70, unit: 'kg' },
    }

    // Act
    const summary = summaryOf(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('Weight · 70 kg'))
  })

  it('gives no summary when nothing summarisable is present', () => {
    // Arrange — a Patient with no name and no birthDate
    const bare = { resourceType: 'Patient', id: 'pat-3' }

    // Act
    const summary = summaryOf(decoded(bare))

    // Assert
    expect(summary).toEqual(Option.none())
  })

  it('summarises a DiagnosticReport by code, effective date, result count and status', () => {
    // Arrange
    const report = {
      resourceType: 'DiagnosticReport',
      id: 'dr-1',
      status: 'final',
      code: { text: 'Laboratory report' },
      effectiveDateTime: '2026-08-13T17:02:00.000Z',
      result: [{ reference: 'Observation/a' }, { reference: 'Observation/b' }],
    }

    // Act / Assert
    expect(summaryOf(decoded(report))).toEqual(
      Option.some('Laboratory report · 2026-08-13 · 2 results · final')
    )
  })

  it('dates a DiagnosticReport collected in the evening by the reader’s day, not the UTC instant’s', () => {
    // Arrange — collected 13 Aug at 20:30 in Toronto, already 14 Aug in UTC
    const report = {
      resourceType: 'DiagnosticReport',
      id: 'dr-3',
      status: 'final',
      code: { text: 'Laboratory report' },
      effectiveDateTime: '2026-08-14T00:30:00.000Z',
      result: [{ reference: 'Observation/a' }],
    }

    // Act / Assert
    expect(summaryOf(decoded(report))).toEqual(
      Option.some('Laboratory report · 2026-08-13 · 1 result · final')
    )
  })

  it('summarises a DiagnosticReport with effectivePeriod by its start and end days, one day when they are the same', () => {
    // Arrange — a period over three days, and one within a day
    const reportOver = (start: string, end: string): FhirResource =>
      decoded({
        resourceType: 'DiagnosticReport',
        id: 'dr-2',
        status: 'final',
        code: { text: 'Laboratory report' },
        effectivePeriod: { start, end },
        result: [{ reference: 'Observation/a' }],
      })

    // Act / Assert
    expect([
      summaryOf(reportOver('2026-08-13T08:00:00.000Z', '2026-08-15T17:00:00.000Z')),
      summaryOf(reportOver('2026-08-13T08:00:00.000Z', '2026-08-13T17:00:00.000Z')),
    ]).toEqual([
      Option.some('Laboratory report · 2026-08-13 – 2026-08-15 · 1 result · final'),
      Option.some('Laboratory report · 2026-08-13 · 1 result · final'),
    ])
  })

  it('summarises a Practitioner by name, and one with no name not at all', () => {
    // Arrange
    const named = {
      resourceType: 'Practitioner',
      id: 'prac-1',
      name: [{ text: 'Dr. Okafor' }],
    }
    const bare = { resourceType: 'Practitioner', id: 'prac-2' }

    // Act / Assert
    expect(summaryOf(decoded(named))).toEqual(Option.some('Dr. Okafor'))
    expect(summaryOf(decoded(bare))).toEqual(Option.none())
  })

  it('summarises an ImagingStudy by its modalities in series order and its description, then the day it started', () => {
    // Arrange
    const studyOf = (fields: object): FhirResource =>
      decoded({
        resourceType: 'ImagingStudy',
        id: 'is-1',
        status: 'available',
        subject: { reference: 'Patient/pat-7' },
        ...fields,
      })
    const ct = { system: 'http://dicom.nema.org/resources/ontology/DCM', code: 'CT' }
    const pt = { system: 'http://dicom.nema.org/resources/ontology/DCM', code: 'PT' }
    const studies = [
      studyOf({ modality: [ct], description: 'Chest', started: '2024-03-02T15:30:22.000Z' }),
      studyOf({ modality: [ct], started: '2024-03-02T15:30:22.000Z' }),
      studyOf({ modality: [pt, ct], description: 'Whole body', started: '2024-03-02' }),
      studyOf({}),
    ]

    // Act
    const summaries = studies.map(summaryOf)

    // Assert
    expect(summaries).toEqual([
      Option.some('CT Chest · 2024-03-02'),
      Option.some('CT · 2024-03-02'),
      Option.some('PT CT Whole body · 2024-03-02'),
      Option.none(),
    ])
  })

  it('dates an ImagingStudy by the day the instant it started falls on in the reader’s time zone', () => {
    // Arrange — 1 am UTC on 3 March is 8 pm on 2 March in Toronto
    const study = decoded({
      resourceType: 'ImagingStudy',
      id: 'is-2',
      status: 'available',
      subject: { reference: 'Patient/pat-7' },
      modality: [{ code: 'CT' }],
      description: 'Chest',
      started: '2024-03-03T01:00:00.000Z',
    })

    // Act
    const summary = summaryOf(study)

    // Assert
    expect(summary).toEqual(Option.some('CT Chest · 2024-03-02'))
  })

  it('summarises a ServiceRequest by its code, else by an identifier typed an accession number, whichever system it is in', () => {
    // Arrange
    const requestOf = (fields: object): FhirResource =>
      decoded({
        resourceType: 'ServiceRequest',
        id: 'sr-1',
        status: 'completed',
        intent: 'order',
        subject: { reference: 'Patient/pat-7' },
        ...fields,
      })
    const accessionNumber = {
      type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'ACSN' }] },
      system: 'https://hospital.example/accession',
      value: '12345',
    }
    const placerNumber = {
      type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0203', code: 'PLAC' }] },
      system: 'https://hospital.example/placer',
      value: '678',
    }
    const requests = [
      requestOf({ code: { text: 'Chest CT' }, identifier: [accessionNumber] }),
      requestOf({ identifier: [placerNumber, accessionNumber] }),
      requestOf({ identifier: [placerNumber] }),
    ]

    // Act
    const summaries = requests.map(summaryOf)

    // Assert
    expect(summaries).toEqual([
      Option.some('Chest CT'),
      Option.some('Accession 12345'),
      Option.none(),
    ])
  })

  it('gives a DocumentReference no summary', () => {
    // Arrange
    const document = {
      resourceType: 'DocumentReference',
      id: 'doc-1',
      status: 'current',
      content: [{ attachment: { contentType: 'text/plain' } }],
    }

    // Act / Assert
    expect(summaryOf(decoded(document))).toEqual(Option.none())
  })

  it('summarises a concept by a later coding’s display before an earlier coding’s code, and a quantity with its comparator', () => {
    // Arrange
    const observation = {
      resourceType: 'Observation',
      id: 'obs-2',
      status: 'final',
      code: { coding: [{ code: '29463-7' }, { code: '27113001', display: 'Body weight' }] },
      valueQuantity: { value: 5, comparator: '<', unit: 'mg' },
    }

    // Act
    const summary = summaryOf(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('Body weight · <5 mg'))
  })

  it('summarises a quantity by its code when it has no unit, and a concept by a code when no coding has a display', () => {
    // Arrange
    const observation = {
      resourceType: 'Observation',
      id: 'obs-3',
      status: 'final',
      code: { coding: [{ code: '29463-7' }] },
      valueQuantity: { value: 81, code: 'mg' },
    }

    // Act
    const summary = summaryOf(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('29463-7 · 81 mg'))
  })

  it('summarises an Observation by a coded value', () => {
    // Arrange — a coded result, as a LifeLabs report gives one
    const observation = {
      resourceType: 'Observation',
      id: 'obs-4',
      status: 'final',
      code: { text: 'COVID-19 PCR' },
      valueCodeableConcept: { text: 'Negative' },
    }

    // Act
    const summary = summaryOf(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('COVID-19 PCR · Negative'))
  })

  it('summarises what a resource no decode made does state, its other summary fields left undefined', () => {
    // Arrange — resources built in code, which leave absent fields undefined where a decode leaves null
    // oxlint-disable typescript/no-unsafe-type-assertion -- values no decode produces, to reach the fields left undefined
    const undecoded = [
      { resourceType: 'Patient', id: 'pat-9', birthDate: '1990-01-02' },
      { resourceType: 'Practitioner', id: 'pr-9' },
      { resourceType: 'MedicationRequest', id: 'mr-9', status: 'active' },
      { resourceType: 'MedicationDispense', id: 'md-9' },
      { resourceType: 'Observation', id: 'obs-9', valueString: 'positive' },
      { resourceType: 'DiagnosticReport', id: 'dr-9', status: 'final' },
      { resourceType: 'ImagingStudy', id: 'is-9', description: 'Chest' },
      { resourceType: 'ServiceRequest', id: 'sr-9' },
    ] as unknown as readonly FhirResource[]
    // oxlint-enable typescript/no-unsafe-type-assertion

    // Act
    const summaries = undecoded.map(summaryOf)

    // Assert
    expect(summaries).toEqual([
      Option.some('1990-01-02'),
      Option.none(),
      Option.some('active'),
      Option.none(),
      Option.some('positive'),
      Option.some('final'),
      Option.some('Chest'),
      Option.none(),
    ])
  })

  it('summarises a decoded resource, every absent field null', () => {
    // Arrange — what a decode hands the plan
    const patient = decoded({
      resourceType: 'Patient',
      id: 'pat-7',
      name: [{ given: ['Tyra'], family: 'Banks' }],
      birthDate: '1990-01-02',
    })

    // Act / Assert
    expect(summaryOf(patient)).toEqual(Option.some('Tyra Banks · 1990-01-02'))
  })
})
