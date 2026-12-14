/**
 * Use referrers: the records that reference a record, with the fields they
 * do so in, off the review's resolution, which more than one section of the
 * record's sheet reads.
 *
 * @packageDocumentation
 */
import { RecordKeyed, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { dedupeInOrderBy } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Equal, HashMap, Option } from 'effect'
import { useMemo } from 'react'

import * as RowText from '../wording/row-text.ts'

/** A top-level field a referrer references the record in, and the `display` its reference there holds once resolved; `None` when it holds none. */
interface ReferencingField {
  readonly field: string
  readonly display: Option.Option<string>
}

/** A record that references another, and the top-level fields it does so in, in the order its resource holds them. */
interface Referrer {
  readonly record: RowText.ReferencedRecord
  readonly fields: Arr.NonEmptyReadonlyArray<ReferencingField>
}

/**
 * The top-level fields of `referrer`'s resource as reviewed holding a
 * reference that names the record under `key`
 * (`PlanResolution.ResolvedReference`'s `namedRecordKey`), each once, in
 * the order the resource holds them, beside the display the first such
 * reference in the field holds once resolved.
 */
const fieldsNamingIn = (
  key: RecordKey.Type,
  referrer: PlanResolution.ResolvedRecord
): readonly ReferencingField[] =>
  dedupeInOrderBy(
    Arr.filterMap(referrer.resolvedReferences, ({ path, reference, namedRecordKey }) =>
      namedRecordKey.pipe(
        Option.filter(Equal.equals(key)),
        Option.map((): ReferencingField => ({
          field: RowText.topLevelFieldOf(path),
          display: Option.fromNullable(reference.display),
        }))
      )
    ),
    ({ field }) => field
  )

/**
 * The records of `review`'s resolution that reference the record under
 * `key` by any reference that names it (`namedRecordKey`: by provisional
 * literal, source URL or logical reference), in plan order, each once, with
 * the fields it does so in ({@link fieldsNamingIn}). A record is never its
 * own referrer.
 */
const referrersOf = (
  { resolution }: Pick<Review, 'resolution'>,
  referencedRecords: RowText.ReferencedRecords,
  key: RecordKey.Type
): readonly Referrer[] =>
  Arr.filterMap(resolution, (referrer) =>
    Option.all({
      record: HashMap.get(referencedRecords, RecordKeyed.keyOf(referrer)).pipe(
        Option.filter((referencing) => !RecordKeyed.sameKey(referencing.key, key))
      ),
      fields: Option.liftPredicate(fieldsNamingIn(key, referrer), Arr.isNonEmptyReadonlyArray),
    })
  )

/**
 * The records that reference `resolved`'s record ({@link referrersOf}), read
 * again only when the review, the titles or the record change.
 */
const useReferrers = (
  review: Review,
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): readonly Referrer[] => {
  const key = RecordKeyed.keyOf(resolved)
  return useMemo(
    () => referrersOf(review, referencedRecords, key),
    [review, referencedRecords, key]
  )
}

export { referrersOf, useReferrers }
export type { ReferencingField, Referrer }
