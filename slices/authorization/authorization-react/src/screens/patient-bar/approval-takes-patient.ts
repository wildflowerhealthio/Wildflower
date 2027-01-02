import { Grant, GrantDraft } from '@wildflowerhealthio/scopes-core'

import { hasPatientContextScope } from './has-patient-context-scope.ts'

/**
 * Whether approving `draft` sends a `patient/` scope, and so has to name a
 * patient. It reads what is sent, not the draft: a `patient/` scope that an
 * all-patients wildcard beside it covers (`patient/Observation.r` under
 * `system/*.r`) is not sent.
 */
const approvalTakesPatient = (draft: GrantDraft.GrantDraft): boolean =>
  hasPatientContextScope(Grant.parse(GrantDraft.serialize(draft)))

export { approvalTakesPatient }
