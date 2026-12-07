/**
 * Sheet references: what a record's sheet reads of the references between
 * its record and the others of the plan, off the plan and its resolution.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  type RecordKey,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Equal, HashMap, Option } from 'effect'

import * as RowText from './row-text.ts'

/**
 * One reference a record makes, as its sheet lists it: where it sits, the
 * type it names when it says one, what it shows, and the record of the
 * import it names, when it names one.
 */
interface ReferenceMade {
  /** Its path in the record's resource, which no other reference of the record shares. */
  readonly path: string
  /** The top-level field holding it. */
  readonly field: string
  readonly referencedType: Option.Option<string>
  readonly display: string
  /** Whether it keeps its display alone: the record it names is not added, or it names none. */
  readonly isDisplayOnly: boolean
  readonly record: Option.Option<RowText.ReferencedRecord>
}

/**
 * The type a `reference` that names no record of the import names: its own
 * `type`, else the type its literal reference spells, `<Type>/<id>`.
 */
const typeStatedBy = (reference: ReferenceType): Option.Option<string> =>
  Option.fromNullable(reference.type).pipe(
    Option.orElse(() =>
      Option.fromNullable(reference.reference).pipe(
        Option.flatMap((literal) => Option.fromNullable(literal.split('/').at(-2))),
        Option.filter((type) => type !== '')
      )
    )
  )

/**
 * The references `resolved`'s record makes, in the order its resource
 * holds them: every one with something to show, the ones its row's detail
 * lists.
 *
 * @remarks
 * Which record of the import a reference names is read off the record's
 * resource as reviewed, before its references are resolved
 * (`RowText.recordNamedBy`): when several records merge into one existing
 * record, a resolved reference names them all alike, and the reference as
 * the record states it names the one it was written for. A reference that
 * names none shows what its resolved self shows
 * (`RowText.referenceDisplayOf`).
 */
const referencesMadeBy = (
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): readonly ReferenceMade[] => {
  const resolvedByPath = HashMap.fromIterable(
    resolved.resolvedReferences.map(({ path, reference }) => [path, reference] as const)
  )
  return Arr.filterMap(
    ResourceReferences.collect(PlanEntry.reviewedResourceOf(resolved.entry)),
    ({ path, reference }) => {
      const record = RowText.recordNamedBy(referencedRecords, reference)
      const resolvedReference = Option.getOrElse(HashMap.get(resolvedByPath, path), () => reference)
      return Option.map(
        Option.orElse(Option.map(record, RowText.displayOfRecord), () =>
          RowText.referenceDisplayOf(referencedRecords, resolvedReference)
        ),
        ({ display, isDisplayOnly }): ReferenceMade => ({
          path,
          field: RowText.topLevelFieldOf(path),
          referencedType: Option.orElse(
            Option.map(record, ({ resourceType }) => resourceType),
            () => typeStatedBy(resolvedReference)
          ),
          display,
          isDisplayOnly,
          record,
        })
      )
    }
  )
}

/** A record that references another, and the top-level field it does so in. */
interface Referrer {
  readonly record: RowText.ReferencedRecord
  readonly field: string
}

/**
 * The records of `review`'s plan that reference the record under `key`
 * (`RecordReferences.referrersOf`, the referrers the cards and rows count),
 * in plan order, once per top-level field each does so in.
 *
 * @remarks
 * The field is read off the referrer's resource as reviewed, before its
 * references are resolved, as {@link referencesMadeBy} reads the record a
 * reference names.
 */
const referrersOf = (
  referencedRecords: RowText.ReferencedRecords,
  { plan }: Pick<Review, 'plan'>,
  key: RecordKey.Type
): readonly Referrer[] => {
  const entriesByKey = HashMap.fromIterable(
    plan.entries.map((entry) => [entry.record.key, entry] as const)
  )
  return Arr.filterMap(RecordReferences.referrersOf(plan.recordReferences, key), (referrerKey) =>
    Option.all({
      entry: HashMap.get(entriesByKey, referrerKey),
      record: HashMap.get(referencedRecords.byKey, referrerKey),
    })
  ).flatMap(({ entry, record }) =>
    Arr.dedupe(
      Arr.filterMap(
        ResourceReferences.collect(PlanEntry.reviewedResourceOf(entry)),
        ({ path, reference }) =>
          RowText.recordNamedBy(referencedRecords, reference).pipe(
            Option.filter((named) => Equal.equals(named.key, key)),
            Option.map(() => RowText.topLevelFieldOf(path))
          )
      )
    ).map((field): Referrer => ({ record, field }))
  )
}

/** How many records reference a record in one field of one type. */
interface ReferrerCount {
  readonly resourceType: string
  readonly field: string
  readonly records: number
}

/** `referrers` counted by their type and field, in the order each first comes. */
const countsByFieldOf = (referrers: readonly Referrer[]): readonly ReferrerCount[] =>
  groupInOrder(referrers, ({ record, field }) =>
    Data.struct({ resourceType: record.resourceType, field })
  ).map(({ key, items }): ReferrerCount => ({ ...key, records: items.length }))

/** How many of `referrers` reference the record as their `subject`. */
const subjectReferrersIn = (referrers: readonly Referrer[]): number =>
  referrers.filter(({ field }) => field === 'subject').length

export { countsByFieldOf, referencesMadeBy, referrersOf, subjectReferrersIn }
export type { ReferenceMade, Referrer, ReferrerCount }
