/**
 * A resolution memo: what resolving an import plan found for each record,
 * held by the objects it was found from, beside the instant and the plan's
 * records it was found under. Resolving a plan again gives back the same
 * object for each record nothing it is resolved from has changed for.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import type { DateTime, Option } from 'effect'

import type { ImportPlan, PlanEntry, RecordKey } from '../../domain/index.ts'
import type { Contribution } from '../../merging/index.ts'
import type * as ExistingWrites from './existing-writes.ts'
import type * as PlanResolution from './plan-resolution.ts'
import * as RecordKeysBySpelling from './record-keys-by-spelling.ts'

/**
 * The memo of one plan's resolution at one instant.
 *
 * - `reachableRecordsFound`: by a resource, the keys of the records it can
 *   reach ({@link reachableRecordsOf}).
 * - `landedRecordsFound`: by an entry, then the entries of the records its
 *   resource as reviewed can reach, the record landed.
 * - `existingWritesFound`: by the contributions to one existing record in
 *   merge order, then the entries of the records the existing record can
 *   reach, what is written for it. A contribution is never an entry, so
 *   where the one list ends and the other starts is never in doubt.
 * - `resolvedRecordsFound`: each record resolved, by its landed record and
 *   what is written for it, when something is.
 *
 * @remarks
 * Like the plan's differences memo, a value that is filled as it is read:
 * every key is made of objects that never change, and the same objects
 * always give the same value. The instant and the plan's records are not
 * in any key: the memo is made with them ({@link of}), and a plan it is
 * read with is that plan with other choices.
 */
interface Type {
  readonly now: DateTime.DateTime
  readonly recordKeysBySpelling: RecordKeysBySpelling.Type
  readonly reachableRecordsFound: WeakTupleMap.Type<
    readonly [FhirResource],
    readonly RecordKey.Type[]
  >
  readonly landedRecordsFound: WeakTupleMap.Type<
    readonly [PlanEntry.Type, ...PlanEntry.Type[]],
    PlanResolution.LandedRecord
  >
  readonly existingWritesFound: WeakTupleMap.Type<
    readonly [Contribution.Type, ...(Contribution.Type | PlanEntry.Type)[]],
    Option.Option<ExistingWrites.Write>
  >
  readonly resolvedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.LandedRecord, ...FhirResourceWithId[]],
    PlanResolution.ResolvedRecord
  >
}

/**
 * The memo of `plan`'s resolution at `now`, nothing found yet.
 *
 * @remarks
 * The caller keeps one rule: a plan resolved by this memo is `plan` with
 * other choices or edits (`ImportPlan.choose`, `reset`, `setEdit`), so its
 * records are `plan`'s. A read again makes a new memo.
 */
const of = (now: DateTime.DateTime, plan: ImportPlan.Type): Type => ({
  now,
  recordKeysBySpelling: RecordKeysBySpelling.of(plan),
  reachableRecordsFound: WeakTupleMap.make(),
  landedRecordsFound: WeakTupleMap.make(),
  existingWritesFound: WeakTupleMap.make(),
  resolvedRecordsFound: WeakTupleMap.make(),
})

/**
 * The keys of the records `resource` can reach
 * (`RecordKeysBySpelling.reachableFrom`): the ones `memo` holds for it.
 * When it holds none, they are found and held there.
 */
const reachableRecordsOf = (memo: Type, resource: FhirResource): readonly RecordKey.Type[] =>
  WeakTupleMap.getOrInsertComputed(memo.reachableRecordsFound, [resource], () =>
    RecordKeysBySpelling.reachableFrom(memo.recordKeysBySpelling, resource)
  )

export { of, reachableRecordsOf }
export type { Type }
