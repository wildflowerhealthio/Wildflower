import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  emptyReference,
  makeIdentifier,
  ReferenceSchema,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import * as PatientSubject from './patient-subject.ts'
import {
  namingPatientBy,
  SAMPLE_RESOURCES,
  SAMPLES_BY_TYPE,
} from './sample-resources.test-helpers.ts'

const literal: ReferenceType = { ...emptyReference, reference: 'Patient/elsewhere' }

/** The types of {@link SAMPLE_RESOURCES} whose patient subject is `tag` when each holds `held` in its field for a patient. */
const typesWithSubject = (
  tag: PatientSubject.Type['_tag'],
  held: ReferenceType
): readonly string[] =>
  SAMPLE_RESOURCES.filter(
    (resource) => PatientSubject.of(namingPatientBy(resource, held))._tag === tag
  ).map(({ resourceType }) => resourceType)

const TYPES_WITH_A_PATIENT_FIELD: readonly string[] = SAMPLE_RESOURCES.filter(
  (resource) => 'subject' in resource || 'patient' in resource
).map(({ resourceType }) => resourceType)

describe('PatientSubject.of', () => {
  test('reads every type with a field for a patient, a List included, as naming the reference it holds there', () => {
    expect({
      named: typesWithSubject('Named', literal),
      references: SAMPLE_RESOURCES.map((resource) =>
        PatientSubject.referenceIfNamed(PatientSubject.of(namingPatientBy(resource, literal)))
      ).filter(Option.isSome),
    }).toEqual({
      named: TYPES_WITH_A_PATIENT_FIELD,
      references: TYPES_WITH_A_PATIENT_FIELD.map(() => Option.some(literal)),
    })
  })

  test('reads a type always about one patient that names no one as missing its patient, and every other type as not about one', () => {
    expect({
      missing: typesWithSubject('Missing', emptyReference),
      notAboutOnePatient: typesWithSubject('NotAboutOnePatient', emptyReference),
    }).toEqual({
      missing: TYPES_WITH_A_PATIENT_FIELD.filter((resourceType) => resourceType !== 'List'),
      notAboutOnePatient: SAMPLE_RESOURCES.map(({ resourceType }) => resourceType).filter(
        (resourceType) =>
          resourceType === 'List' || !TYPES_WITH_A_PATIENT_FIELD.includes(resourceType)
      ),
    })
  })

  const chart = makeIdentifier(new URL('https://ehr.example/Patient'), 'p-1')
  test.each<readonly [string, ReferenceType | null, PatientSubject.Type['_tag']]>([
    ['no subject', null, 'Missing'],
    ['an empty one', emptyReference, 'Missing'],
    ['a display alone', { ...emptyReference, display: 'Tyra Ashford' }, 'Missing'],
    [
      'a type and a qualified identifier',
      { ...emptyReference, type: 'Patient', identifier: chart },
      'Named',
    ],
    ['a qualified identifier with no type', { ...emptyReference, identifier: chart }, 'Named'],
    [
      'an identifier with no system',
      { ...emptyReference, type: 'Patient', identifier: { ...chart, system: null } },
      'Missing',
    ],
    [
      'an identifier with no value',
      { ...emptyReference, type: 'Patient', identifier: { ...chart, value: null } },
      'Missing',
    ],
  ])('reads an Observation whose subject is %s', (_, held, expected) => {
    expect(PatientSubject.of({ ...SAMPLES_BY_TYPE.Observation, subject: held })._tag).toBe(expected)
  })

  test('property: a literal always names someone, and neither a literal nor an identifier never does', () => {
    fc.assert(
      fc.property(Arbitrary.make(ReferenceSchema), (held) => {
        const [withLiteral, withNeither] = [
          { ...held, reference: 'Patient/p-1' },
          { ...held, reference: null, identifier: null },
        ].map((reference) =>
          PatientSubject.isMissing(
            PatientSubject.of({ ...SAMPLES_BY_TYPE.Observation, subject: reference })
          )
        )

        expect({ withLiteral, withNeither }).toEqual({ withLiteral: false, withNeither: true })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
