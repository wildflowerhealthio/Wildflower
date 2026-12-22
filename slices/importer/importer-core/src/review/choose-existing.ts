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
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`RecordChoice.mergeFillingGaps`).
 *
 * @param mintId - Draws an id for each record `existing` sits under the id
 *   if saved as new of; `ProvisionalId.randomResourceId` outside tests
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): what has accumulated into `existing` when
 * the record's turn comes is applied to it first.
 *
 * `existing` may sit under another record's id if saved as new: it appeared
 * on the server after Find candidates. A record is never saved as new under
 * an id a server record holds; it draws a fresh id instead. So saving that
 * record as new writes beside the merge, not over it.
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
      chosen.entries.map((entry) => {
        const entrysIdIfSavedAsNewCollidesWithServer =
          IncomingResource.resourceTypeOf(entry) === existing.resourceType &&
          entry.idIfSavedAsNew === existing.id
        if (entrysIdIfSavedAsNewCollidesWithServer) {
          return PlanEntry.withIdIfSavedAsNew(entry, mintId())
        }
        return entry
      })
    )
  })

/**
 * SKETCH (#1470). `plan` with the record under `key` merged into the
 * incoming record under `into`, taking the fields that fill a gap: the rule
 * for a person of this import the reviewer picks, as {@link chooseExisting}
 * is for a server record.
 *
 * @returns `None` when the merge is not one to offer: the two are one record
 *   or of two types, `into` is not saved as new, or the record under `key`
 *   has an identity match on the server, which is where it goes instead
 */
declare const chooseIncoming: (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  into: RecordKey.Type
) => Option.Option<ImportPlan.Type>

export { chooseExisting, chooseIncoming }
