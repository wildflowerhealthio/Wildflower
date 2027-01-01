import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { GrantDraft } from '@wildflowerhealthio/scopes-core'
import { Equal, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import wideningCases from '../../../../patient-access-widening-test-vectors.json'
import type { OAuthConsentResource } from '../../queries/index.ts'
import { makePatientAccessWidening } from './patient-access-widening.ts'

const adaAndGrace: PatientLimit.Type = { kind: 'patients', ids: ['ada', 'grace'] }

/** The shared cases, as `grant.rs`'s `the_shared_widening_cases_hold` reads them. */
const WideningCases = Schema.NonEmptyArray(
  Schema.Struct({
    name: Schema.String,
    standingLimit: PatientLimit.Schema,
    standingScopes: Schema.Array(Schema.String),
    approvedScopes: Schema.Array(Schema.String),
    approvalPatient: Schema.NullOr(Schema.String),
    widens: Schema.Boolean,
  })
)

describe('makePatientAccessWidening', () => {
  test.each(Schema.decodeUnknownSync(WideningCases)(wideningCases))(
    'agrees with the server on $name',
    ({ standingLimit, standingScopes, approvedScopes, approvalPatient, widens }) => {
      const widening = makePatientAccessWidening(
        consentWith({ patientLimit: standingLimit, scopes: standingScopes }),
        GrantDraft.fromScopes(approvedScopes),
        approvalPatient
      )

      expect(Option.isSome(widening)).toBe(widens)
    }
  )

  test('a scope added for a new patient says both, and lists only `patient/` scopes', () => {
    const widening = makePatientAccessWidening(
      consentWith({
        patientLimit: PatientLimit.onlyPatient('ada'),
        scopes: ['patient/Patient.r', 'system/Condition.r'],
      }),
      GrantDraft.fromScopes(['patient/Observation.r', 'patient/Condition.r', 'openid']),
      'grace'
    )

    expect(Option.getOrNull(widening)).toEqual({
      approvalPatient: 'grace',
      standingScopesForPatient: ['patient/Patient.r'],
      addedScopesForOthers: ['patient/Observation.r'],
    })
  })

  test('an app with no standing grant gives nothing more', () => {
    expect(
      makePatientAccessWidening(
        consentWith(null),
        GrantDraft.fromScopes(['patient/Observation.r']),
        'ada'
      )
    ).toEqual(Option.none())
  })

  test('two are equal only when they say the same', () => {
    const addedFor = (
      approvedScopes: readonly string[]
    ): ReturnType<typeof makePatientAccessWidening> =>
      makePatientAccessWidening(
        consentWith({ patientLimit: adaAndGrace, scopes: [] }),
        GrantDraft.fromScopes(approvedScopes),
        'ada'
      )

    expect(
      Equal.equals(addedFor(['patient/Patient.r']), addedFor(['patient/Patient.r', 'openid']))
    ).toBe(true)
    expect(Equal.equals(addedFor(['patient/Patient.r']), addedFor(['patient/Patient.rs']))).toBe(
      false
    )
  })
})

// Helpers

const consentWith = (
  standingPatientAccess: OAuthConsentResource['standingPatientAccess']
): OAuthConsentResource => ({
  id: 'consent-1',
  clientId: 'app.example',
  clientName: 'Fitbit Sync',
  redirectUri: 'https://app.example/cb',
  scopes: [],
  preApprovedScopes: [],
  patient: null,
  launchBoundPatient: null,
  registration: { status: 'registered' },
  missingApprovalScopes: [],
  standingPatientAccess,
})
