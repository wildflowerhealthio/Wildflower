/**
 * Use referenced by: what a record's sheet shows under **Referenced by**,
 * how many records reference its record in each field of each type.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, identity, Option } from 'effect'
import { useMemo } from 'react'

import type * as SheetReferences from '../sheet-references.ts'

/** How many records reference a record in one field of one type. */
interface ReferrerCount {
  readonly resourceType: string
  readonly field: string
  readonly records: number
}

/**
 * What **Referenced by** shows of `referrers`: how many reference the
 * record by their type and each field they do so in, in the order each
 * first comes. `None`, and no section, while nothing references it.
 */
const referencedByOf = (
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<Arr.NonEmptyReadonlyArray<ReferrerCount>> => {
  const counts: readonly ReferrerCount[] = groupInOrder(
    referrers.flatMap(({ record, fields }) =>
      fields.map((field) => Data.struct({ resourceType: record.resourceType, field }))
    ),
    identity
  ).map(({ key, items }) => ({ ...key, records: items.length }))
  return Option.liftPredicate(counts, Arr.isNonEmptyReadonlyArray)
}

/** {@link referencedByOf}, read again only when the referrers change. */
const useReferencedBy = (
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<Arr.NonEmptyReadonlyArray<ReferrerCount>> =>
  useMemo(() => referencedByOf(referrers), [referrers])

export { referencedByOf, useReferencedBy }
