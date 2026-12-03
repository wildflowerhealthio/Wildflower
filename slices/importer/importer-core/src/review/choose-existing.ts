/**
 * The rule for an existing record the reviewer picks for an incoming record.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import * as ImportPlan from '../domain/plan/import-plan.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import type * as RecordKey from '../domain/records/record-key.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'

/**
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`RecordChoice.mergeFillingGaps`).
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): the records ahead of this one in merge order
 * contribute to `existing` first.
 *
 * @returns `None` when `plan` holds no entry for a record under `key`.
 */
const chooseExisting = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<ImportPlan.Type> =>
  Option.map(possibleMergeIntoPicked(plan, key, existing), ({ differences }) =>
    ImportPlan.choose(plan, [key], RecordChoice.mergeFillingGaps(existing, differences))
  )

export { chooseExisting }
