/**
 * Colliding records: a server record that sits under the id another record
 * of the plan would be saved as new under, which no other may merge into.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type Option } from 'effect'

import {
  type ImportPlan,
  IncomingResource,
  PlanEntry,
  type RecordKey,
  RecordKeyed,
} from '../domain/index.ts'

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

export { otherRecordCollidingWith }
