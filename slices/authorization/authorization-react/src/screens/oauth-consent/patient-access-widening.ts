import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { Grant, GrantDraft, Scope } from '@wildflowerhealthio/scopes-core'
import { Data, Option } from 'effect'

import type { OAuthConsentResource } from '../../queries/index.ts'

/**
 * The `patient/` access an approval gives beyond what it names, because the
 * app holds one set of scopes for everyone it is allowed for. At least one of
 * the two lists holds a scope. Two of them are equal when they say the same.
 */
interface PatientAccessWidening {
  /** The patient the approval names. */
  readonly approvalPatient: string
  /**
   * The scopes the app already holds, when `approvalPatient` is somebody it
   * isn't allowed for yet; empty otherwise.
   */
  readonly standingScopesForPatient: readonly string[]
  /**
   * The scopes the approval adds, when the app is allowed for somebody else
   * too; empty otherwise.
   */
  readonly addedScopesForOthers: readonly string[]
}

/** Whether `limit` admits anybody but `patientId`. */
const admitsSomeoneElse = (limit: PatientLimit.Type, patientId: string): boolean =>
  limit.kind === 'anyone' || limit.ids.some((admittedId) => admittedId !== patientId)

/** Whether `scope` is a FHIR scope confined to the token's patient. */
const isPatientContextScope = (scope: string): boolean =>
  Scope.MultiScope.fhirScopes(Grant.parse([scope])).some((fhirScope) =>
    fhirScope.hasContext(Scope.Contexts.Fhir.patient)
  )

/**
 * What approving `draft` for `approvalPatient` gives beyond what it names, or
 * `None` when it gives nothing more: the app has no standing grant, no patient
 * is named, or neither list of {@link PatientAccessWidening} holds a scope.
 *
 * @remarks
 * `authorization-server-rust` refuses an unacknowledged approval on the same
 * rule (`AuthorizationCodeGrant::would_widen_patient_access`). The consent
 * names only the standing grant's `patient/` scopes, so a scope its
 * `system/` ones cover is recognised by `preApprovedScopes`.
 */
const makePatientAccessWidening = (
  { standingPatientAccess, preApprovedScopes }: OAuthConsentResource,
  draft: GrantDraft.GrantDraft,
  approvalPatient: string | null
): Option.Option<PatientAccessWidening> => {
  if (standingPatientAccess === null || approvalPatient === null) return Option.none()
  const { patientLimit, scopes: standingScopes } = standingPatientAccess
  const heldAlready = Grant.parse([...standingScopes, ...preApprovedScopes])
  const standingScopesForPatient = PatientLimit.admits(patientLimit, approvalPatient)
    ? []
    : standingScopes
  const addedScopesForOthers = admitsSomeoneElse(patientLimit, approvalPatient)
    ? GrantDraft.serialize(draft).filter(
        (scope) =>
          isPatientContextScope(scope) &&
          !Scope.MultiScope.within(Grant.parse([scope]), heldAlready)
      )
    : []
  return standingScopesForPatient.length === 0 && addedScopesForOthers.length === 0
    ? Option.none()
    : Option.some(
        Data.struct({
          approvalPatient,
          standingScopesForPatient: Data.array(standingScopesForPatient),
          addedScopesForOthers: Data.array(addedScopesForOthers),
        })
      )
}

export { makePatientAccessWidening }
export type { PatientAccessWidening }
