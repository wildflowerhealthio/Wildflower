/**
 * Use referrers: the records that reference a record, with the fields they
 * do so in, off the review's resolution, which more than one section of the
 * record's sheet reads.
 *
 * @packageDocumentation
 */
import { type RecordKey, RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Equal, HashMap, Option } from 'effect'
import { useMemo } from 'react'

import * as RowText from '../wording/row-text.ts'

/** A record that references another, and the top-level fields it does so in, in the order its resource holds them. */
interface Referrer {
  readonly record: RowText.ReferencedRecord
  readonly fields: Arr.NonEmptyReadonlyArray<string>
}

/**
 * The top-level fields of `referrer`'s resource as reviewed holding a
 * reference that names the record under `key`
 * (`PlanResolution.ResolvedReference`'s `namedRecordKey`), each once, in
 * the order the resource holds them.
 */
const fieldsNamingIn = (
  key: RecordKey.Type,
  referrer: PlanResolution.ResolvedRecord
): readonly string[] =>
  Arr.dedupe(
    Arr.filterMap(referrer.resolvedReferences, ({ path, namedRecordKey }) =>
      namedRecordKey.pipe(
        Option.filter(Equal.equals(key)),
        Option.map(() => RowText.topLevelFieldOf(path))
      )
    )
  )

/**
 * The records of `review`'s plan that reference the record under `key`
 * (`RecordReferences.referrersOf`, the referrers the cards and rows count),
 * in plan order, each once, with the fields it does so in
 * ({@link fieldsNamingIn}). A referrer whose resource as reviewed no longer
 * holds such a reference, once the reviewer edits it out, is left out.
 */
const referrersOf = (
  { plan, resolution }: Pick<Review, 'plan' | 'resolution'>,
  referencedRecords: RowText.ReferencedRecords,
  key: RecordKey.Type
): readonly Referrer[] => {
  const resolvedByKey = HashMap.fromIterable(
    resolution.map((resolved) => [resolved.entry.record.key, resolved] as const)
  )
  return Arr.filterMap(RecordReferences.referrersOf(plan.recordReferences, key), (referrerKey) =>
    Option.all({
      record: HashMap.get(referencedRecords, referrerKey),
      fields: HashMap.get(resolvedByKey, referrerKey).pipe(
        Option.map((referrer) => fieldsNamingIn(key, referrer)),
        Option.filter(Arr.isNonEmptyReadonlyArray)
      ),
    })
  )
}

/**
 * The records that reference `resolved`'s record ({@link referrersOf}), read
 * again only when the review, the titles or the record change.
 */
const useReferrers = (
  review: Review,
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): readonly Referrer[] => {
  const { key } = resolved.entry.record
  return useMemo(
    () => referrersOf(review, referencedRecords, key),
    [review, referencedRecords, key]
  )
}

export { referrersOf, useReferrers }
export type { Referrer }
