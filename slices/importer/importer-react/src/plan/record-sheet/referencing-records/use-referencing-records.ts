/**
 * Use referencing records: what a record's sheet shows under
 * **Referencing records** while its record is not added, the records that
 * reference it.
 *
 * @packageDocumentation
 */
import { IncomingRecord, PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { useMemo } from 'react'

import type * as SheetReferences from '../sheet-references.ts'

/** How many referrers **Referencing records** lists before it counts the rest. */
const LISTED = 3

/** What **Referencing records** shows while the record is not added. */
interface ReferencingRecordsSection {
  /** How many referrers are left with a subject that is no linked Patient record; `None` for a record that is no Patient, or when none are. */
  readonly withoutLinkedPatient: Option.Option<number>
  /** The first referrers, at most {@link LISTED}. */
  readonly listed: Arr.NonEmptyReadonlyArray<SheetReferences.Referrer>
  /** How many referrers there are beyond those listed; `None` when there are none. */
  readonly more: Option.Option<number>
}

/** How many of `referrers` reference the record as their `subject`. */
const subjectReferrersIn = (referrers: readonly SheetReferences.Referrer[]): number =>
  referrers.filter(({ fields }) => Arr.contains(fields, 'subject')).length

/**
 * What **Referencing records** shows of `referrers`, the records that
 * reference `resolved`'s record. `None`, and no section, unless the
 * record's choice is not to add it and something references it.
 */
const referencingRecordsOf = (
  resolved: PlanResolution.ResolvedRecord,
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<ReferencingRecordsSection> => {
  const { entry } = resolved
  return Option.liftPredicate(referrers, Arr.isNonEmptyReadonlyArray).pipe(
    Option.filter(() =>
      Option.exists(PlanEntry.effectiveChoice(entry), RecordChoice.is('DontAdd'))
    ),
    Option.map((nonEmptyReferrers): ReferencingRecordsSection => ({
      withoutLinkedPatient: Option.liftPredicate(
        subjectReferrersIn(nonEmptyReferrers),
        (subjectReferrers) =>
          IncomingRecord.resourceTypeOf(entry.record) === 'Patient' && subjectReferrers > 0
      ),
      listed: Arr.headNonEmpty(Arr.chunksOf(nonEmptyReferrers, LISTED)),
      more: Option.liftPredicate(nonEmptyReferrers.length - LISTED, (more) => more > 0),
    }))
  )
}

/** {@link referencingRecordsOf}, read again only when the record or its referrers change. */
const useReferencingRecords = (
  resolved: PlanResolution.ResolvedRecord,
  referrers: readonly SheetReferences.Referrer[]
): Option.Option<ReferencingRecordsSection> =>
  useMemo(() => referencingRecordsOf(resolved, referrers), [resolved, referrers])

export { referencingRecordsOf, useReferencingRecords }
