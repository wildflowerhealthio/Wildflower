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

  it('throws on a resource that does not encode, rather than summarising it as it is', () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a value no decode produces, to reach the defect path
    const notEncodable = { resourceType: 'Patient', id: 7 } as unknown as FhirResource

    expect(() => summaryIfDescribed(notEncodable)).toThrow()
  })

  it('reads a decoded resource in its wire form, so its summary survives the nulls decoding leaves', () => {
    // Arrange — what a decode hands the plan, every absent field null
    const patient = decoded({
      resourceType: 'Patient',
      id: 'pat-7',
      name: [{ given: ['Tyra'], family: 'Banks' }],
      birthDate: '1990-01-02',
    })

    // Act / Assert
    expect(summaryIfDescribed(patient)).toEqual(Option.some('Tyra Banks · 1990-01-02'))
  })

  it('describes a resource once, giving the same summary after, and a lookalike resource afresh', () => {
    // Arrange
    const wire = {
      resourceType: 'Patient',
      id: 'pat-7',
      name: [{ given: ['Tyra'], family: 'Banks' }],
      birthDate: '1990-01-02',
    }
    const patient = decoded(wire)
    const lookalike = decoded(wire)

    // Act
    const [first, again, other] = [patient, patient, lookalike].map(summaryIfDescribed)

    // Assert
    expect({
      isSameAgain: first === again,
      isSameForLookalike: first === other,
      summaries: [first, again, other],
    }).toEqual({
      isSameAgain: true,
      isSameForLookalike: false,
      summaries: Array.from({ length: 3 }, () => Option.some('Tyra Banks · 1990-01-02')),
    })
  })
})
