import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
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
    const summary = summaryIfDescribed(decoded(patient))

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
    const summary = summaryIfDescribed(decoded(patient))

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
    const summary = summaryIfDescribed(decoded(request))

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
    const summaries = [request, dispense].map((resource) => summaryIfDescribed(decoded(resource)))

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
    const summary = summaryIfDescribed(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('Weight · 70 kg'))
  })

  it('gives no summary when nothing summarisable is present', () => {
    // Arrange — a Patient with no name and no birthDate
    const bare = { resourceType: 'Patient', id: 'pat-3' }

    // Act
    const summary = summaryIfDescribed(decoded(bare))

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
    expect(summaryIfDescribed(decoded(report))).toEqual(
      Option.some('Laboratory report · 2026-08-13T17:02:00.000Z · 2 results · final')
    )
  })

  it('summarises a DiagnosticReport with effectivePeriod instead of effectiveDateTime', () => {
    // Arrange
    const report = {
      resourceType: 'DiagnosticReport',
      id: 'dr-2',
      status: 'final',
      code: { text: 'Laboratory report' },
      effectivePeriod: {
        start: '2026-08-13T08:00:00.000Z',
        end: '2026-08-13T17:00:00.000Z',
      },
      result: [{ reference: 'Observation/a' }],
    }

    // Act / Assert
    expect(summaryIfDescribed(decoded(report))).toEqual(
      Option.some(
        'Laboratory report · 2026-08-13T08:00:00.000Z – 2026-08-13T17:00:00.000Z · 1 result · final'
      )
    )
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
    expect(summaryIfDescribed(decoded(named))).toEqual(Option.some('Dr. Okafor'))
    expect(summaryIfDescribed(decoded(bare))).toEqual(Option.none())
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
    expect(summaryIfDescribed(decoded(document))).toEqual(Option.none())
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
    const summary = summaryIfDescribed(decoded(observation))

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
    const summary = summaryIfDescribed(decoded(observation))

    // Assert
    expect(summary).toEqual(Option.some('29463-7 · 81 mg'))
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
    ] as unknown as readonly FhirResource[]
    // oxlint-enable typescript/no-unsafe-type-assertion

    // Act
    const summaries = undecoded.map(summaryIfDescribed)

    // Assert
    expect(summaries).toEqual([
      Option.some('1990-01-02'),
      Option.none(),
      Option.some('active'),
      Option.none(),
      Option.some('positive'),
      Option.some('final'),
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
    expect(summaryIfDescribed(patient)).toEqual(Option.some('Tyra Banks · 1990-01-02'))
  })
})
