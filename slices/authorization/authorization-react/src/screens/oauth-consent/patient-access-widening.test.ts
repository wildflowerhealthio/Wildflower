import type { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { GrantDraft } from '@wildflowerhealthio/scopes-core'
import { Equal, Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import type { OAuthConsentResource } from '../../queries/index.ts'
import { makePatientAccessWidening } from './patient-access-widening.ts'

const ada: PatientLimit.Type = { kind: 'patients', ids: ['ada'] }
const adaAndGrace: PatientLimit.Type = { kind: 'patients', ids: ['ada', 'grace'] }
const nobody: PatientLimit.Type = { kind: 'patients', ids: [] }
const anyone: PatientLimit.Type = { kind: 'anyone' }

/** What approving `approvedScopes` gives beyond what it names, over a standing grant. */
const wideningFor = ({
  patientLimit,
  standingScopes,
  approvedScopes,
  approvalPatient,
  preApprovedScopes = [],
}: {
  readonly patientLimit: PatientLimit.Type
  readonly standingScopes: readonly string[]
  readonly approvedScopes: readonly string[]
  readonly approvalPatient: string | null
  readonly preApprovedScopes?: readonly string[]
}): ReturnType<typeof makePatientAccessWidening> =>
  makePatientAccessWidening(
    consentWith({ patientLimit, scopes: standingScopes }, preApprovedScopes),
    GrantDraft.fromScopes(approvedScopes),
    approvalPatient
  )

describe('makePatientAccessWidening', () => {
  // The cases `grant.rs`'s `would_widen_patient_access` tests hold the server to.
  test.each([
    ['a patient already in the limit', ada, 'ada', false],
    ['a patient outside the limit', ada, 'grace', true],
    ['the first patient of a grant for nobody', nobody, 'grace', true],
    ['any patient of a grant for anyone', anyone, 'grace', false],
    ['no patient', ada, null, false],
  ])('covered scopes approved for %s', (_name, patientLimit, approvalPatient, widens) => {
    const widening = wideningFor({
      patientLimit,
      standingScopes: ['patient/*.cruds'],
      approvedScopes: ['patient/Observation.r', 'openid'],
      approvalPatient,
    })

    expect(Option.getOrNull(widening)).toEqual(
      widens
        ? {
            approvalPatient,
            standingScopesForPatient: ['patient/*.cruds'],
            addedScopesForOthers: [],
          }
        : null
    )
  })

  test.each([
    ['somebody else is allowed', adaAndGrace, ['patient/Observation.r']],
    ['anyone is allowed', anyone, ['patient/Observation.r']],
    ['nobody else is allowed', ada, []],
  ])('a scope added while %s', (_name, patientLimit, addedScopesForOthers) => {
    const widening = wideningFor({
      patientLimit,
      standingScopes: ['patient/Patient.r', 'patient/Patient.s'],
      approvedScopes: ['patient/Patient.rs', 'patient/Observation.r', 'system/Condition.r'],
      approvalPatient: 'ada',
    })

    expect(Option.getOrNull(widening)).toEqual(
      addedScopesForOthers.length === 0
        ? null
        : { approvalPatient: 'ada', standingScopesForPatient: [], addedScopesForOthers }
    )
  })

  test('a scope added for a new patient says both', () => {
    expect(
      Option.getOrNull(
        wideningFor({
          patientLimit: ada,
          standingScopes: ['patient/Patient.r'],
          approvedScopes: ['patient/Observation.r'],
          approvalPatient: 'grace',
        })
      )
    ).toEqual({
      approvalPatient: 'grace',
      standingScopesForPatient: ['patient/Patient.r'],
      addedScopesForOthers: ['patient/Observation.r'],
    })
  })

  test('a scope a standing `system/` one covers adds nothing', () => {
    expect(
      wideningFor({
        patientLimit: adaAndGrace,
        standingScopes: [],
        approvedScopes: ['patient/Observation.r'],
        approvalPatient: 'ada',
        preApprovedScopes: ['patient/Observation.r'],
      })
    ).toEqual(Option.none())
  })

  test('an app with no standing grant gives nothing more', () => {
    expect(
      makePatientAccessWidening(
        consentWith(null, []),
        GrantDraft.fromScopes(['patient/Observation.r']),
        'ada'
      )
    ).toEqual(Option.none())
  })

  test('two are equal only when they say the same', () => {
    const addedFor = (
      approvedScopes: readonly string[]
    ): ReturnType<typeof makePatientAccessWidening> =>
      wideningFor({
        patientLimit: adaAndGrace,
        standingScopes: [],
        approvedScopes,
        approvalPatient: 'ada',
      })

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
  standingPatientAccess: OAuthConsentResource['standingPatientAccess'],
  preApprovedScopes: readonly string[]
): OAuthConsentResource => ({
  id: 'consent-1',
  clientId: 'app.example',
  clientName: 'Fitbit Sync',
  redirectUri: 'https://app.example/cb',
  scopes: [],
  preApprovedScopes,
  patient: null,
  registration: { status: 'registered' },
  missingApprovalScopes: [],
  standingPatientAccess,
})
