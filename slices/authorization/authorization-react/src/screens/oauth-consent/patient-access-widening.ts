import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { Grant, GrantDraft, Scope } from '@wildflowerhealthio/scopes-core'
import { Data, Option } from 'effect'

import type { OAuthConsentResource } from '../../queries/index.ts'
import { hasPatientContextScope } from '../patient-bar/index.ts'

/**
 * The `patient/` access an approval gives beyond what it names, because the
 * app holds one set of scopes for everyone it is allowed for. At least one of
 * the two lists holds a scope. Two of them are equal when they say the same.
 */
interface PatientAccessWidening {
  /** Who the approval allows the app for. */
  readonly approvedLimit: PatientLimit.Type
  /**
   * The scopes the app already holds, when `approvedLimit` admits somebody it
   * isn't allowed for yet; empty otherwise.
   */
  readonly standingScopesForAddedPatients: readonly string[]
  /**
   * The scopes the approval adds, when the app is allowed for somebody
   * `approvedLimit` leaves out; empty otherwise.
   */
  readonly addedScopesForOthers: readonly string[]
}

/** Whether `scope` is a FHIR scope confined to the token's patient. */
const isPatientContextScope = (scope: string): boolean =>
  hasPatientContextScope(Grant.parse([scope]))

/** `limit`, equal to any other that lists the same patients in the same order. */
const comparableLimitOf = (limit: PatientLimit.Type): PatientLimit.Type =>
  limit.kind === 'anyone'
    ? Data.struct(limit)
    : Data.struct({ kind: limit.kind, ids: Data.array(limit.ids) })

/**
 * What approving `draft` for `approvedLimit` gives beyond what it names, or
 * `None` when it gives nothing more: the app has no standing grant, or
 * neither list of {@link PatientAccessWidening} holds a scope.
 *
 * @remarks
 * `authorization-server-rust` refuses an unacknowledged approval on the same
 * rule (`AuthorizationCodeGrant::would_widen_patient_access`), and both are
 * tested on `slices/authorization/patient-access-widening-test-vectors.json`.
 */
const makePatientAccessWidening = (
  { standingPatientAccess }: OAuthConsentResource,
  draft: GrantDraft.GrantDraft,
  approvedLimit: PatientLimit.Type
): Option.Option<PatientAccessWidening> => {
  if (standingPatientAccess === null) return Option.none()
  const { patientLimit: standingLimit, scopes: standingScopes } = standingPatientAccess
  const standingGrant = Grant.parse(standingScopes)
  const standingScopesForAddedPatients = PatientLimit.admitsSomeoneOutside(
    approvedLimit,
    standingLimit
  )
    ? standingScopes.filter(isPatientContextScope)
    : []
  const addedScopesForOthers = PatientLimit.admitsSomeoneOutside(standingLimit, approvedLimit)
    ? GrantDraft.serialize(draft).filter(
        (scope) =>
          isPatientContextScope(scope) &&
          !Scope.MultiScope.within(Grant.parse([scope]), standingGrant)
      )
    : []
  return standingScopesForAddedPatients.length === 0 && addedScopesForOthers.length === 0
    ? Option.none()
    : Option.some(
        Data.struct({
          approvedLimit: comparableLimitOf(approvedLimit),
          standingScopesForAddedPatients: Data.array(standingScopesForAddedPatients),
          addedScopesForOthers: Data.array(addedScopesForOthers),
        })
      )
}

export { makePatientAccessWidening }
export type { PatientAccessWidening }
