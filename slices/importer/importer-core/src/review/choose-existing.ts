/**
 * The rule for an existing record the reviewer picks for an incoming record.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Option } from 'effect'

import {
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
} from '../domain/index.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'

/**
 * `entry` with a fresh id if saved as new when `existing`, a server record,
 * sits under its id if saved as new; else `entry` itself. A record is never
 * saved as new under an id a server record holds; it draws a fresh id instead.
 *
 * @param mintId - Draws one id each time it is called; called once when
 *   `existing` sits under the entry's id if saved as new, and not otherwise.
 */
const withIdIfSavedAsNewMovedOff = (
  mintId: () => string,
  existing: FhirResourceWithId,
  entry: PlanEntry.Type
): PlanEntry.Type =>
  IncomingResource.resourceTypeOf(entry) === existing.resourceType &&
  entry.idIfSavedAsNew === existing.id
    ? PlanEntry.withIdIfSavedAsNew(entry, mintId())
    : entry

/**
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`RecordChoice.mergeFillingGaps`).
 *
 * @param mintId - Draws an id for each record `existing` sits under the id
 *   if saved as new of; `randomResourceId` outside tests
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): what has accumulated into `existing` when
 * the record's turn comes is applied to it first.
 *
 * `existing` may sit under another record's id if saved as new: it appeared
 * on the server after Find candidates. That record's id if saved as new is
 * then moved off it ({@link withIdIfSavedAsNewMovedOff}), so saving it as
 * new writes beside the merge, not over it.
 *
 * @returns `None` when `plan` holds no entry for a record under `key`.
 */
const chooseExisting = (
  mintId: () => string,
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<ImportPlan.Type> =>
  Option.map(possibleMergeIntoPicked(plan, key, existing), ({ differences }) => {
    const chosen = ImportPlan.choose(
      plan,
      [key],
      RecordChoice.mergeFillingGaps(existing, differences)
    )
    return ImportPlan.withEntries(
      chosen,
      chosen.entries.map((entry) => withIdIfSavedAsNewMovedOff(mintId, existing, entry))
    )
  })

export { chooseExisting }
