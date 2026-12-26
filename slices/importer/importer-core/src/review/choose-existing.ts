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

export { chooseExisting, otherRecordCollidingWith }
