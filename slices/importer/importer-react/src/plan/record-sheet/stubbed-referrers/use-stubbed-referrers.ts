/**
 * Use stubbed referrers: what a record's sheet shows under
 * **Referencing records** while its record is not added, the records that
 * reference it.
 *
 * @packageDocumentation
 */
import {
  IncomingResource,
  RecordChoice,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { useMemo } from 'react'

import type { Referrer } from '../use-referrers.ts'

/** How many referrers **Referencing records** lists before it counts the rest. */
const LISTED = 3

/** What **Referencing records** shows while the record is not added. */
interface StubbedReferrers {
  /** How many referrers are left with a subject that is no linked Patient record; `None` for a record that is no Patient, or when none are. */
  readonly withoutLinkedPatient: Option.Option<number>
  /** The first referrers, at most {@link LISTED}. */
  readonly listed: Arr.NonEmptyReadonlyArray<Referrer>
  /** How many referrers there are beyond those listed; `None` when there are none. */
  readonly more: Option.Option<number>
}

/** How many of `referrers` reference the record as their `subject`. */
const subjectReferrersIn = (referrers: readonly Referrer[]): number =>
  referrers.filter(({ fields }) => Arr.some(fields, ({ field }) => field === 'subject')).length

/** Whether `referrer` is written, new or updated, and so writes its stub. */
const isWritten = ({ record }: Referrer): boolean =>
  record.label === 'Create' || record.label === 'Update'

/**
 * What **Referencing records** shows of the records written, new or
 * updated, among `referrers`, the records that reference `resolved`'s
 * record ({@link isWritten}). `None`, and no section, unless the record's
 * choice is not to add it and a record written references it.
 */
const stubbedReferrersOf = (
  resolved: PlanResolution.ResolvedRecord,
  allReferrers: readonly Referrer[]
): Option.Option<StubbedReferrers> => {
  const referrers = allReferrers.filter(isWritten)
  const isNotAdded = Option.exists(
    RecordReviewed.effectiveChoiceOf(resolved),
    RecordChoice.is('DontAdd')
  )
  const leavesReferrersStubbed = isNotAdded && Arr.isNonEmptyReadonlyArray(referrers)
  const subjectReferrers = subjectReferrersIn(referrers)
  const isPatient = IncomingResource.resourceTypeOf(resolved) === 'Patient'
  return leavesReferrersStubbed
    ? Option.some({
        withoutLinkedPatient:
          isPatient && subjectReferrers > 0 ? Option.some(subjectReferrers) : Option.none(),
        listed: Arr.headNonEmpty(Arr.chunksOf(referrers, LISTED)),
        more: Option.liftPredicate(referrers.length - LISTED, (more) => more > 0),
      })
    : Option.none()
}

/** {@link stubbedReferrersOf}, read again only when the record or its referrers change. */
const useStubbedReferrers = (
  resolved: PlanResolution.ResolvedRecord,
  referrers: readonly Referrer[]
): Option.Option<StubbedReferrers> =>
  useMemo(() => stubbedReferrersOf(resolved, referrers), [resolved, referrers])

export { stubbedReferrersOf, useStubbedReferrers }
