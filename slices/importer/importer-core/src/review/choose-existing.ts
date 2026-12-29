/**
 * The rule for an existing record the reviewer picks for an incoming record.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

import {
  ImportPlan,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
} from '../domain/index.ts'
import { possibleMergeIntoPicked } from './possible-merges.ts'

/**
 * The entry of another record of `plan` than the one under `key` whose id
 * collides with `picked`'s: a record of `picked`'s type that would be saved
 * as new under `picked`'s id (`PlanEntry.idIfSavedAsNew`). `None` for
 * nearly every server record.
 *
 * @remarks
 * Merging into `picked` beside it would write two resources under one
 * literal reference, which `ImportWrite.of` throws on. Such a server
 * record is taken to be that record's own, written since Find candidates
 * ran.
 */
const otherRecordCollidingWith = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  picked: FhirResourceWithId
): Option.Option<PlanEntry.Type> =>
  Arr.findFirst(
    plan.entries,
    (entry) =>
      !RecordKeyed.sameKey(entry, key) &&
      IncomingResource.resourceTypeOf(entry) === picked.resourceType &&
      PlanEntry.idIfSavedAsNew(entry) === picked.id
  )

/**
 * `plan` with the record under `key` merged into `existing`, a server
 * record the reviewer picks. The merge takes the fields that fill a gap in
 * `existing` (`RecordChoice.mergeFillingGaps`).
 *
 * @remarks
 * The differences are those of the possible merge into `existing`
 * (`possibleMergeIntoPicked`): what has accumulated into `existing` when
 * the record's turn comes is applied to it first.
 *
 * A pick of a server record another record's id collides with
 * ({@link otherRecordCollidingWith}) is refused: merging into it would
 * leave that record to be saved as new over it, or beside it as a second
 * record of one entity. The page says why before a reviewer can make it.
 *
 * @returns `None`, the plan unchanged, when `plan` holds no entry for a
 *   record under `key`, and when the pick is refused.
 */
const chooseExisting = (
  plan: ImportPlan.Type,
  key: RecordKey.Type,
  existing: FhirResourceWithId
): Option.Option<ImportPlan.Type> =>
  Option.isSome(otherRecordCollidingWith(plan, key, existing))
    ? Option.none()
    : Option.map(possibleMergeIntoPicked(plan, key, existing), ({ differences }) =>
        ImportPlan.choose(plan, [key], RecordChoice.mergeFillingGaps(existing, differences))
      )

/**
 * SKETCH (#1470). Every entry of `plan` whose record `entry`'s could merge
 * into, in plan order: each other one of its type that merges into no
 * incoming record itself, so a person is offered once, as the record that
 * prevails for them.
 *
 * @remarks
 * None for a record with an identity match on the server that may be its
 * own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`, from #1872): the server
 * record is where it goes. Offering only records that merge into no other
 * is what keeps a chain from coming back on itself.
 */
declare const incomingRecordsToMergeInto: (
  plan: ImportPlan.Type,
  entry: PlanEntry.Type
) => readonly PlanEntry.Type[]

/**
 * SKETCH (#1470). `plan` with the record under `merged` merged into the one
 * under `prevailing`, and that one edited to `editOfPrevailing` when the
 * reviewer made an edit. It is one choice and at most one edit, each made
 * as any other is:
 *
 * 1. Had the record under `prevailing` been merged into an incoming record,
 *    it is saved as new instead, so it prevails
 *    (`ImportPlan.choose` with `SaveAsNewRecord`).
 * 2. The record under `merged` is merged into it (`ImportPlan.choose` with
 *    `MergeIntoIncomingRecord`). That removes its own edit, as any choice
 *    that changes what a record merges into does.
 * 3. The edit is set (`ImportPlan.setEdit`).
 *
 * @returns `None` when the record under `prevailing` is not one the other
 *   could merge into ({@link incomingRecordsToMergeInto}), read after step 1.
 *
 * @remarks
 * Nothing is copied from the merged record by the import. What the reviewer
 * wants of it they move into the edit by hand, and from then on it is that
 * record's edit and nothing more: it stays when the merge is undone, and it
 * is dropped by a read again, as every edit is.
 */
declare const mergeIncomingRecords: (
  plan: ImportPlan.Type,
  merge: {
    readonly merged: RecordKey.Type
    readonly prevailing: RecordKey.Type
    readonly editOfPrevailing: Option.Option<FhirResource>
  }
) => Option.Option<ImportPlan.Type>

export {
  chooseExisting,
  incomingRecordsToMergeInto,
  mergeIncomingRecords,
  otherRecordCollidingWith,
}
