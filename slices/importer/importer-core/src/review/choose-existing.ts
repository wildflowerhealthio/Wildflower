/**
 * The rule for an existing record the reviewer picks for an incoming record.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import { ImportPlan, RecordChoice, type RecordKey } from '../domain/index.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'

/**
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`RecordChoice.mergeFillingGaps`).
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): what has accumulated into `existing` when
 * the record's turn comes is applied to it first. They are read off the
 * record's resource, not its edit: a pick moves where an edit starts, and
 * so removes the edit (`ImportPlan.choose`), unless the record already
 * merges into `existing`; then it keeps the edit, which the fields taken
 * do not change.
 *
 * @returns `None` when `plan` holds no entry for a record under `key`.
 */
const chooseExisting = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<ImportPlan.Type> =>
  Option.map(
    possibleMergeIntoPicked(ImportPlan.setEdit(plan, key, Option.none()), key, existing),
    ({ differences }) =>
      ImportPlan.choose(plan, [key], RecordChoice.mergeFillingGaps(existing, differences))
  )

export { chooseExisting }
