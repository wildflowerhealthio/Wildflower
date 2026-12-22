import { IdentifierAndReference, withForbiddenId } from '@wildflowerhealthio/fhir-r4/data-types'
import { Observation } from '@wildflowerhealthio/fhir-r4/resources'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { formatKinds, formatRegistry } from '../../formats/index.ts'
import { detached, SOURCE } from '../../testing/import-plan.test-helpers.ts'
import { namesNoPatient } from './names-no-patient.ts'

/**
 * Covers which resources name no patient: the types asked, and what in their
 * reference to a patient names someone.
 */

/** The wire of each type with what R4 requires of it, naming no patient: `{}` where R4 requires the reference. */
const WIRES_NAMING_NO_PATIENT = [
  { resourceType: 'AllergyIntolerance', patient: {} },
  { resourceType: 'Binary', contentType: 'application/pdf' },
  { resourceType: 'CarePlan', status: 'active', intent: 'plan', subject: {} },
  { resourceType: 'Condition', subject: {} },
  { resourceType: 'Consent', status: 'active', scope: {}, category: [] },
  { resourceType: 'DiagnosticReport', status: 'final', code: {} },
  { resourceType: 'DocumentReference', status: 'current', content: [] },
  {
    resourceType: 'Endpoint',
    status: 'active',
    connectionType: {},
    payloadType: [],
    address: 'https://ehr.example/fhir',
  },
  { resourceType: 'Goal', lifecycleStatus: 'active', description: {}, subject: {} },
  { resourceType: 'ImagingStudy', status: 'available', subject: {} },
  { resourceType: 'Immunization', status: 'completed', vaccineCode: {}, patient: {} },
  { resourceType: 'List', status: 'current', mode: 'working' },
  { resourceType: 'Location' },
  { resourceType: 'MedicationAdministration', status: 'completed', subject: {} },
  { resourceType: 'MedicationDispense', status: 'completed' },
  { resourceType: 'MedicationRequest', status: 'active', intent: 'order', subject: {} },
  { resourceType: 'MedicationStatement', status: 'active', subject: {} },
  { resourceType: 'Observation', status: 'final', code: {} },
  { resourceType: 'Organization' },
  { resourceType: 'Patient' },
  { resourceType: 'PlanDefinition', status: 'active' },
  { resourceType: 'Practitioner' },
  { resourceType: 'Procedure', status: 'completed', subject: {} },
  { resourceType: 'Provenance', target: [], recorded: '2026-01-02T00:00:00Z', agent: [] },
  { resourceType: 'ServiceRequest', status: 'active', intent: 'order', subject: {} },
]

/** An Observation whose `subject` is `subject`. */
const observationOf = (subject: object): ReturnType<typeof detached> =>
  detached({ resourceType: 'Observation', status: 'final', code: { text: 'Weight' }, subject })

describe('namesNoPatient', () => {
  it('should ask the types that are one patient’s record, and no other', () => {
    // Act
    const asked = WIRES_NAMING_NO_PATIENT.filter((wire) => namesNoPatient(detached(wire)))

    // Assert
    expect(asked.map(({ resourceType }) => resourceType)).toEqual([
      'AllergyIntolerance',
      'CarePlan',
      'Condition',
      'Consent',
      'DiagnosticReport',
      'DocumentReference',
      'Goal',
      'ImagingStudy',
      'Immunization',
      'MedicationAdministration',
      'MedicationDispense',
      'MedicationRequest',
      'MedicationStatement',
      'Observation',
      'Procedure',
      'ServiceRequest',
    ])
  })

  it.each([
    ['a literal', { reference: 'Patient/p-1' }, false],
    [
      'a type and a qualified identifier',
      { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
      false,
    ],
    ['nothing', {}, true],
    ['a display alone', { display: 'Tyra Ashford' }, true],
    ['a blank literal', { reference: ' ' }, true],
    ['an identifier with no type', { identifier: { system: SOURCE, value: 'tyra' } }, true],
    ['an identifier with no system', { type: 'Patient', identifier: { value: 'tyra' } }, true],
  ])('should read a subject holding %s', (_, subject, expected) => {
    // Act / Assert
    expect(namesNoPatient(observationOf(subject))).toBe(expected)
  })

  it('should read any patient reference with a literal as naming one, and with neither a literal nor an identifier as naming none', () => {
    // Arrange
    const observation = Schema.decodeUnknownSync(withForbiddenId(Observation.Schema))({
      resourceType: 'Observation',
      status: 'final',
      code: {},
    })

    fc.assert(
      fc.property(Arbitrary.make(IdentifierAndReference.ReferenceSchema), (subject) => {
        // Act
        const [withLiteral, withDisplayAlone] = [
          { ...subject, reference: 'Patient/p-1' },
          { ...subject, reference: null, identifier: null },
        ].map((named) => namesNoPatient({ ...observation, subject: named }))

        // Assert
        expect({ withLiteral, withDisplayAlone }).toEqual({
          withLiteral: false,
          withDisplayAlone: true,
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should never ask about a source file, of any format', () => {
    // Arrange
    const sourceFiles = formatKinds.map((kind) =>
      detached({
        resourceType: 'DocumentReference',
        status: 'current',
        category: [{ coding: [formatRegistry[kind].sourceFileFormat.coding] }],
        content: [],
      })
    )

    // Act / Assert
    expect(sourceFiles.map(namesNoPatient)).toEqual(formatKinds.map(() => false))
  })
})
