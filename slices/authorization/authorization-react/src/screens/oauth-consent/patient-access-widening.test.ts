import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { GrantDraft } from '@wildflowerhealthio/scopes-core'
import { Equal, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import wideningCases from '../../../../patient-access-widening-test-vectors.json'
import type { OAuthConsentResource } from '../../queries/index.ts'
import { makePatientAccessWidening } from './patient-access-widening.ts'

const adaAndGrace = PatientLimit.onlyPatients(['ada', 'grace'])

/** The shared cases, as `grant.rs`'s `the_shared_widening_cases_hold` reads them. */
const WideningCases = Schema.NonEmptyArray(
  Schema.Struct({
    name: Schema.String,
    standingLimit: PatientLimit.Schema,
    standingScopes: Schema.Array(Schema.String),
    approvedScopes: Schema.Array(Schema.String),
    approvedLimit: PatientLimit.Schema,
    widens: Schema.Boolean,
  })
)

describe('makePatientAccessWidening', () => {
  test.each(Schema.decodeUnknownSync(WideningCases)(wideningCases))(
    'agrees with the server on $name',
    ({ standingLimit, standingScopes, approvedScopes, approvedLimit, widens }) => {
      const widening = makePatientAccessWidening(
        consentWith({ patientLimit: standingLimit, scopes: standingScopes }),
        GrantDraft.fromScopes(approvedScopes),
        approvedLimit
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
      PatientLimit.onlyPatient('grace')
    )

    expect(Option.getOrNull(widening)).toEqual({
      addedPatients: PatientLimit.onlyPatient('grace'),
      standingScopesForAddedPatients: ['patient/Patient.r'],
      addedScopesForOthers: ['patient/Observation.r'],
    })
  })

  test('an app with no standing grant gives nothing more', () => {
    expect(
      makePatientAccessWidening(
        consentWith(null),
        GrantDraft.fromScopes(['patient/Observation.r']),
        PatientLimit.anyone
      )
    ).toEqual(Option.none())
  })

  test('only the patients the standing limit does not admit are added', () => {
    const addedBy = (approvedLimit: PatientLimit.Type): PatientLimit.Type | null =>
      makePatientAccessWidening(
        consentWith({ patientLimit: adaAndGrace, scopes: ['patient/Patient.r'] }),
        GrantDraft.fromScopes(['patient/Observation.r']),
        approvedLimit
      ).pipe(
        Option.map((widening) => widening.addedPatients),
        Option.getOrNull
      )

    expect(addedBy(PatientLimit.onlyPatients(['alan', 'grace', 'ada']))).toEqual(
      PatientLimit.onlyPatient('alan')
    )
    expect(addedBy(PatientLimit.anyone)).toEqual(PatientLimit.anyone)
    // Ada alone adds nobody; Grace, whom it leaves out, receives the new scope.
    expect(addedBy(PatientLimit.onlyPatient('ada'))).toEqual(PatientLimit.nobody)
  })

  test('two are equal only when they say the same', () => {
    const wideningOf = (
      approvedScopes: readonly string[],
      approvedLimit: PatientLimit.Type
    ): ReturnType<typeof makePatientAccessWidening> =>
      makePatientAccessWidening(
        consentWith({ patientLimit: adaAndGrace, scopes: ['patient/Patient.r'] }),
        GrantDraft.fromScopes(approvedScopes),
        approvedLimit
      )
    const forAlan = PatientLimit.onlyPatients(['ada', 'grace', 'alan'])

    expect(
      Equal.equals(
        wideningOf(['patient/Patient.r'], forAlan),
        wideningOf(['patient/Patient.r', 'openid'], PatientLimit.onlyPatients(['grace', 'alan']))
      )
    ).toBe(true)
    expect(
      Equal.equals(
        wideningOf(['patient/Patient.r'], forAlan),
        wideningOf(
          ['patient/Patient.r'],
          PatientLimit.onlyPatients(['ada', 'grace', 'alan', 'edsger'])
        )
      )
    ).toBe(false)
    expect(
      Equal.equals(
        wideningOf(['patient/Observation.r'], PatientLimit.onlyPatient('ada')),
        wideningOf(['patient/Observation.rs'], PatientLimit.onlyPatient('ada'))
      )
    ).toBe(false)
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
  launchBoundPatient: null,
  registration: { status: 'registered' },
  missingApprovalScopes: [],
  standingPatientAccess,
})
