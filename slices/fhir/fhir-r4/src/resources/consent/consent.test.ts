import { AnnotateArrayWithArbitrary } from '@wildflowerhealthio/kitchen-sink/schema'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, Schema, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  atLeastTwoPopulatedSlots,
  atMostOnePopulatedSlot,
  expectChoiceElementGuardFailure,
} from '../../data-types/base/choice-element-passthrough-fields.test-helpers.ts'
import { Code } from '../../data-types/base/code.ts'
import * as FhirDateTime from '../../data-types/base/fhir-date-time.ts'
import { DateTimeSchema } from '../../data-types/base/primitives.ts'
import {
  Attachment,
  CodeableConcept,
  Coding,
  IdentifierAndReference,
  Meta,
  Period,
} from '../../data-types/index.ts'
import {
  Consent,
  ConsentPolicy,
  ConsentProvision,
  ConsentProvisionActor,
  ConsentProvisionData,
  ConsentVerification,
} from './index.ts'
import { SearchParams } from './search-params.ts'

// ---------------------------------------------------------------------------
// Decomposed wire-format proof (see observation.test.ts): each property
// generates one field group from the component schema the struct embeds,
// spreads it over a fixed shell, and round-trips the WHOLE Consent.
// ---------------------------------------------------------------------------

const scope: typeof CodeableConcept.Schema.Type = Schema.decodeSync(CodeableConcept.Schema)({
  coding: [
    { system: 'http://terminology.hl7.org/CodeSystem/consentscope', code: 'patient-privacy' },
  ],
})

const sampleConsent: typeof Consent.Schema.Type = {
  resourceType: 'Consent',
  id: 'consent-1',
  implicitRules: null,
  language: null,
  meta: null,
  contained: [],
  extension: [],
  modifierExtension: [],
  text: null,
  identifier: [],
  status: 'active',
  scope,
  category: [],
  patient: null,
  dateTime: null,
  performer: [],
  organization: [],
  sourceAttachment: null,
  sourceReference: null,
  policy: [],
  policyRule: null,
  verification: [],
  provision: null,
}

const emptyProvision = Schema.decodeSync(ConsentProvision.Schema)({})

const roundTrip = (resource: typeof Consent.Schema.Type): void => {
  const fhir = Schema.encodeSync(Consent.Schema)(resource)
  const decoded = Schema.decodeSync(Consent.Schema)(fhir)
  expect(decoded).toSchemaEqual(Consent.Schema, resource)
}

/** `provision` as the shell's one provision, so a property round-trips it through a whole Consent. */
const withProvision = (
  provision: typeof ConsentProvision.Schema.Type
): typeof Consent.Schema.Type => ({ ...sampleConsent, provision })

const overrideArb = <Fields extends Schema.Struct.Fields>(
  fields: Fields
): fc.Arbitrary<Schema.Schema.Type<Schema.Struct<Fields>>> => Arbitrary.make(Schema.Struct(fields))

const referenceArray = Schema.Array(IdentifierAndReference.ReferenceSchema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

const codeableConceptArray = Schema.Array(CodeableConcept.Schema).pipe(
  AnnotateArrayWithArbitrary({ maxLength: 2 })
)

const codingArray = Schema.Array(Coding.Schema).pipe(AnnotateArrayWithArbitrary({ maxLength: 2 }))

describe('FhirR4Consent', () => {
  test('decodes a minimal wire consent, defaulting every absent field', () => {
    // Arrange — only the 1..1 and 1..* elements
    const wire = {
      resourceType: 'Consent',
      id: 'consent-1',
      status: 'active',
      scope: {
        coding: [
          { system: 'http://terminology.hl7.org/CodeSystem/consentscope', code: 'patient-privacy' },
        ],
      },
      category: [],
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

    // Assert
    expect(decoded).toSchemaEqual(Consent.Schema, sampleConsent)
  })

  test('decodes a full grant consent and re-encodes every field it set', () => {
    // Arrange — one app's grant to read a patient's observations for a year
    const wire = {
      resourceType: 'Consent',
      id: 'grant-1',
      identifier: [{ system: 'http://example.com/grants', value: 'g-1' }],
      status: 'active',
      scope: {
        coding: [
          { system: 'http://terminology.hl7.org/CodeSystem/consentscope', code: 'patient-privacy' },
        ],
      },
      category: [
        {
          coding: [
            { system: 'http://terminology.hl7.org/CodeSystem/consentcategorycodes', code: 'npp' },
          ],
        },
      ],
      patient: { reference: 'Patient/p-1' },
      dateTime: '2026-12-01T10:00:00.000Z',
      performer: [{ reference: 'Patient/p-1' }],
      organization: [{ reference: 'Organization/wildflower' }],
      sourceReference: { reference: 'DocumentReference/signed-form' },
      policy: [{ authority: 'https://example.com', uri: 'https://example.com/policy' }],
      policyRule: { coding: [{ system: 'http://example.com/rules', code: 'opt-in' }] },
      verification: [
        {
          verified: true,
          verifiedWith: { reference: 'Patient/p-1' },
          verificationDate: '2026-12-01T10:05:00.000Z',
        },
      ],
      provision: {
        type: 'permit',
        period: { start: '2026-12-01T10:00:00.000Z', end: '2027-12-01T10:00:00.000Z' },
        actor: [
          {
            role: { coding: [{ code: 'IRCP' }] },
            reference: { reference: 'Endpoint/app-1' },
          },
        ],
        action: [{ coding: [{ code: 'access' }] }],
        securityLabel: [{ code: 'N' }],
        purpose: [{ code: 'TREAT' }],
        class: [{ system: 'http://hl7.org/fhir/resource-types', code: 'Observation' }],
        code: [{ text: 'vital signs' }],
        dataPeriod: { start: '2020-01-01T00:00:00.000Z' },
        data: [{ meaning: 'related', reference: { reference: 'Observation/o-1' } }],
        provision: [{ type: 'deny', class: [{ code: 'DiagnosticReport' }] }],
      },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

    // Assert
    expect(decoded.patient?.reference).toBe('Patient/p-1')
    expect(decoded.provision?.actor[0]?.reference.reference).toBe('Endpoint/app-1')
    expect(decoded.provision?.class[0]?.code).toBe('Observation')
    expect(decoded.provision?.data[0]?.meaning).toBe('related')
    expect(decoded.provision?.provision[0]?.type).toBe('deny')
    expect(decoded.verification[0]?.verified).toBe(true)
    // Encode also emits the defaulted fields, so compare only what the wire set
    expect(Schema.encodeSync(Consent.Schema)(decoded)).toMatchObject(wire)
  })

  test('encode-decode round-trip with shell consent', () => {
    roundTrip(sampleConsent)
  })

  test.each(['status', 'scope', 'category', 'resourceType'] as const)(
    'rejects a consent with no %s — the spec requires it',
    (field) => {
      const { [field]: _dropped, ...without } = Schema.encodeSync(Consent.Schema)(sampleConsent)
      expect(Schema.decodeUnknownEither(Consent.Schema)(without)._tag).toBe('Left')
    }
  )

  test.each([
    // `revoked` is a request status, not a consent state
    { field: 'status', value: 'revoked' },
    { field: 'resourceType', value: 'Contract' },
  ])('rejects $field=$value', ({ field, value }) => {
    const wire = Schema.encodeSync(Consent.Schema)(sampleConsent)
    expect(Schema.decodeUnknownEither(Consent.Schema)({ ...wire, [field]: value })._tag).toBe(
      'Left'
    )
  })

  test.each([
    {
      missing: 'verification.verified',
      patch: { verification: [{ verifiedWith: { reference: 'Patient/p-1' } }] },
    },
    {
      missing: 'provision.actor.role',
      patch: { provision: { actor: [{ reference: { reference: 'Endpoint/app-1' } }] } },
    },
    {
      missing: 'provision.actor.reference',
      patch: { provision: { actor: [{ role: { text: 'recipient' } }] } },
    },
    {
      missing: 'provision.data.meaning',
      patch: { provision: { data: [{ reference: { reference: 'Observation/o-1' } }] } },
    },
    {
      missing: 'provision.data.reference',
      patch: { provision: { data: [{ meaning: 'instance' }] } },
    },
  ])('rejects a consent missing the 1..1 $missing', ({ patch }) => {
    const wire = Schema.encodeSync(Consent.Schema)(sampleConsent)
    expect(Schema.decodeUnknownEither(Consent.Schema)({ ...wire, ...patch })._tag).toBe('Left')
  })

  test.each([
    { field: 'provision.type', value: { provision: { type: 'allow' } } },
    {
      field: 'provision.data.meaning',
      value: { provision: { data: [{ meaning: 'all', reference: { reference: 'Patient/p-1' } }] } },
    },
  ])('rejects a $field outside its value set', ({ value }) => {
    const wire = Schema.encodeSync(Consent.Schema)(sampleConsent)
    expect(Schema.decodeUnknownEither(Consent.Schema)({ ...wire, ...value })._tag).toBe('Left')
  })

  // `category` is 1..*, but only its presence is enforced
  test('decodes an empty category', () => {
    const wire = { ...Schema.encodeSync(Consent.Schema)(sampleConsent), category: [] }
    expect(Schema.decodeUnknownSync(Consent.Schema)(wire).category).toEqual([])
  })

  // ppc-1 (a policy or a policyRule) and ppc-2..ppc-5 (a patient for the
  // privacy, research, adr and treatment scopes) are not enforced
  test.each(['patient-privacy', 'research', 'adr', 'treatment'])(
    'decodes a %s-scoped consent with no policy, no policyRule and no patient',
    (code) => {
      // Arrange
      const wire = {
        ...Schema.encodeSync(Consent.Schema)(sampleConsent),
        scope: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/consentscope', code }] },
      }

      // Act
      const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

      // Assert
      expect(decoded).toMatchObject({
        scope: { coding: [{ code }] },
        policy: [],
        policyRule: null,
        patient: null,
      })
    }
  )

  test('dateTime and verificationDate re-encode at the precision and offset they were written', () => {
    // Arrange — a dateTime at an offset and a verification dated by its day
    const wire = {
      ...Schema.encodeSync(Consent.Schema)(sampleConsent),
      dateTime: '2026-12-01T05:00:00-05:00',
      verification: [{ verified: true, verificationDate: '2026-12-01' }],
    }

    // Act
    const reEncoded = Schema.encodeSync(Consent.Schema)(
      Schema.decodeUnknownSync(Consent.Schema)(wire)
    )

    // Assert
    expect(reEncoded).toMatchObject({
      dateTime: '2026-12-01T05:00:00.000-05:00',
      verification: [{ verified: true, verificationDate: '2026-12-01' }],
    })
  })

  test('sourceAttachment decodes the wire Attachment', () => {
    // Arrange
    const wire = {
      ...Schema.encodeSync(Consent.Schema)(sampleConsent),
      sourceAttachment: { contentType: 'application/pdf', url: 'Binary/signed-form' },
    }

    // Act
    const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

    // Assert
    expect(decoded.sourceAttachment).toEqual(
      Schema.decodeSync(Attachment.Schema)({
        contentType: 'application/pdf',
        url: 'Binary/signed-form',
      })
    )
  })

  test('property: status round-trips', () => {
    fc.assert(
      fc.property(overrideArb({ status: Consent.StatusSchema }), (override) =>
        roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: identifier[] round-trips', () => {
    fc.assert(
      fc.property(
        overrideArb({
          identifier: Schema.Array(IdentifierAndReference.IdentifierSchema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: references round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          patient: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
          performer: referenceArray,
          organization: referenceArray,
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: CodeableConcept fields round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          scope: CodeableConcept.Schema,
          category: codeableConceptArray,
          policyRule: Schema.NullOr(CodeableConcept.Schema),
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: dateTime, policy[] and verification[] round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          dateTime: Schema.NullOr(DateTimeSchema),
          policy: Schema.Array(ConsentPolicy.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
          verification: Schema.Array(ConsentVerification.Schema).pipe(
            AnnotateArrayWithArbitrary({ maxLength: 2 })
          ),
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('property: shell primitives round-trip', () => {
    fc.assert(
      fc.property(
        overrideArb({
          language: Schema.NullOr(Code),
          implicitRules: Schema.NullOr(Schema.URL),
          meta: Schema.NullOr(Meta.Schema),
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: source[x] choice field round-trips', () => {
    fc.assert(
      fc.property(
        atMostOnePopulatedSlot({
          sourceAttachment: Schema.NullOr(Attachment.Schema),
          sourceReference: Schema.NullOr(IdentifierAndReference.ReferenceSchema),
        }),
        (override) => roundTrip({ ...sampleConsent, ...override })
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  describe('source[x] at-most-one guard', () => {
    const prefix = 'source'
    const slots = atLeastTwoPopulatedSlots({
      sourceAttachment: Attachment.Schema,
      sourceReference: IdentifierAndReference.ReferenceSchema,
    })

    test('property: rejects decoding a wire consent populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange — each slot's wire JSON, merged onto the shell's
          const wire = {
            ...Schema.encodeSync(Consent.Schema)(sampleConsent),
            ...Object.fromEntries(
              populated.map(([key, value]) => [key, wireConsentSlot(key, value)])
            ),
          }

          // Act
          const result = Schema.decodeUnknownEither(Consent.Schema)(wire)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('property: rejects encoding a consent populating both slots', () => {
      fc.assert(
        fc.property(slots, (populated) => {
          // Arrange
          const consent = { ...sampleConsent, ...Object.fromEntries(populated) }

          // Act
          const result = Schema.encodeEither(Consent.Schema)(consent)

          // Assert
          expectChoiceElementGuardFailure(result, prefix, populated)
        }),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })
  })

  describe('provision', () => {
    test('property: non-recursive fields round-trip', () => {
      fc.assert(
        fc.property(
          overrideArb({
            type: Schema.NullOr(ConsentProvision.TypeSchema),
            period: Schema.NullOr(Period.Schema),
            actor: Schema.Array(ConsentProvisionActor.Schema).pipe(
              AnnotateArrayWithArbitrary({ maxLength: 2 })
            ),
            action: codeableConceptArray,
            securityLabel: codingArray,
            purpose: codingArray,
            class: codingArray,
            code: codeableConceptArray,
            dataPeriod: Schema.NullOr(Period.Schema),
            data: Schema.Array(ConsentProvisionData.Schema).pipe(
              AnnotateArrayWithArbitrary({ maxLength: 2 })
            ),
          }),
          (override) => roundTrip(withProvision({ ...emptyProvision, ...override }))
        ),
        { numRuns: numRunsFor({ base: 50 }) }
      )
    })

    test('a provision nested two deep keeps its actor, class and data through the wire', () => {
      // Arrange — permit an app, except diagnostic reports, except one of them
      const wire = {
        ...Schema.encodeSync(Consent.Schema)(sampleConsent),
        provision: {
          type: 'permit',
          actor: [{ role: { text: 'recipient' }, reference: { reference: 'Endpoint/app-1' } }],
          provision: [
            {
              type: 'deny',
              class: [{ code: 'DiagnosticReport' }],
              provision: [
                {
                  type: 'permit',
                  data: [{ meaning: 'instance', reference: { reference: 'DiagnosticReport/r-1' } }],
                },
              ],
            },
          ],
        },
      }

      // Act
      const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

      // Assert
      const exception = decoded.provision?.provision[0]
      const exceptionToException = exception?.provision[0]
      expect(exception?.class[0]?.code).toBe('DiagnosticReport')
      expect(exceptionToException?.data[0]?.reference.reference).toBe('DiagnosticReport/r-1')
      expect(Schema.encodeSync(Consent.Schema)(decoded)).toMatchObject(wire)
    })

    test('a nested provision is held to its 1..1 elements too', () => {
      const result = Schema.decodeUnknownEither(Consent.Schema)({
        ...Schema.encodeSync(Consent.Schema)(sampleConsent),
        provision: { provision: [{ provision: [{ data: [{ meaning: 'instance' }] }] }] },
      })

      expect(result._tag).toBe('Left')
    })

    test('the period names the instant its offset says', () => {
      // Arrange
      const wire = {
        ...Schema.encodeSync(Consent.Schema)(sampleConsent),
        provision: { period: { start: '2026-12-01T05:00:00-05:00' } },
      }

      // Act
      const decoded = Schema.decodeUnknownSync(Consent.Schema)(wire)

      // Assert
      const start = decoded.provision?.period?.start
      expect(
        start && DateTime.formatIso(FhirDateTime.startIn(DateTime.zoneMakeOffset(0), start))
      ).toBe('2026-12-01T10:00:00.000Z')
    })
  })
})

describe('ConsentSearchParams', () => {
  test('carries every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'grant-1',
      identifier: 'http://example.com/grants|g-1',
      status: 'active',
      patient: 'Patient/p-1',
      actor: 'Endpoint/app-1',
      scope: 'http://terminology.hl7.org/CodeSystem/consentscope|patient-privacy',
      category: 'http://loinc.org|59284-0',
      date: 'ge2026-12-01',
      period: 'le2027-12-01',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  test('passes a comma-joined value through as written, for the server to read as an OR', () => {
    const query = { actor: 'Endpoint/app-1,Endpoint/app-2', category: 'a,b' }

    expect(Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))).toEqual(
      query
    )
  })

  test.each([
    { reason: 'a status outside the Consent value set', query: { status: 'revoked' } },
    { reason: 'several statuses', query: { status: 'active,inactive' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'a period with an unknown prefix', query: { period: 'xx2026' } },
  ])('rejects $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})

// Helpers

// The wire JSON of one top-level choice slot, encoded through the whole
// consent.
const wireConsentSlot = (key: string, value: unknown): unknown => {
  const encoded: Readonly<Record<string, unknown>> = {
    ...Schema.encodeSync(Consent.Schema)({ ...sampleConsent, [key]: value }),
  }
  return encoded[key]
}
