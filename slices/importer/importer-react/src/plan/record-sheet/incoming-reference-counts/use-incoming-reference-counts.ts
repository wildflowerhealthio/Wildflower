/**
 * Use incoming reference counts: what a record's sheet shows under **Referenced by**,
 * how many records reference its record in each field of each type.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, identity, Option } from 'effect'
import { useMemo } from 'react'

import type * as SheetReferences from '../sheet-references.ts'

/** How many records reference a record in one field of one type. */
interface IncomingReferenceCount {
  readonly resourceType: string
  readonly field: string
  readonly records: number
}

/**
 * What **Referenced by** shows of `referrers`: how many reference the
 * record by their type and each field they do so in, in the order each
 * first comes. `None`, and no section, while nothing references it.
 */
const incomingReferenceCountsOf = (
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<Arr.NonEmptyReadonlyArray<IncomingReferenceCount>> => {
  const counts: readonly IncomingReferenceCount[] = groupInOrder(
    referrers.flatMap(({ record, fields }) =>
      fields.map((field) => Data.struct({ resourceType: record.resourceType, field }))
    ),
    identity
  ).map(({ key, items }) => ({ ...key, records: items.length }))
  return Option.liftPredicate(counts, Arr.isNonEmptyReadonlyArray)
}

/** {@link incomingReferenceCountsOf}, read again only when the referrers change. */
const useIncomingReferenceCounts = (
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<Arr.NonEmptyReadonlyArray<IncomingReferenceCount>> =>
  useMemo(() => incomingReferenceCountsOf(referrers), [referrers])

export { incomingReferenceCountsOf, useIncomingReferenceCounts }
