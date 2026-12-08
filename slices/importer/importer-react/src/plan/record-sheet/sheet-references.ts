/**
 * Sheet references: what a record's sheet reads of the references between
 * its record and the others of the plan, off the review's resolution.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { type RecordKey, RecordReferences } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Equal, HashMap, identity, Option } from 'effect'

import { DISPLAY_ONLY_STATE, REFERENCED_RECORD_STATES } from '../wording/plan-text.ts'
import * as RowText from '../wording/row-text.ts'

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
  /**
   * What the import does with what it names: the label of the record of
   * the import it names (`REFERENCED_RECORD_STATES`); "Display only" when it
   * names none and keeps its display alone; `None` otherwise.
   */
  readonly state: Option.Option<string>
  readonly record: Option.Option<RowText.ReferencedRecord>
}

/**
 * The type a `reference` that names no record of the import names: its own
 * `type`, else the R4 resource type its literal reference spells,
 * `<Type>/<id>`. `None` when it states neither: a literal that is a URL of
 * no resource, a `urn:`, a fragment.
 */
const typeStatedBy = (reference: ReferenceType): Option.Option<string> =>
  Option.fromNullable(reference.type).pipe(
    Option.orElse(() =>
      Option.fromNullable(reference.reference).pipe(
        Option.flatMap((literal) => Option.fromNullable(literal.split('/').at(-2))),
        Option.filter(ResourceType.is)
      )
    )
  )

/**
 * The references `resolved`'s record makes, in the order its resource
 * holds them: every one with something to show
 * (`RowText.referenceDisplayOf`), the ones its row's detail lists, each
 * beside the record of the import it names (`RowText.namedRecordOf`).
 */
const referencesMadeBy = (
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): readonly ReferenceMade[] =>
  Arr.filterMap(resolved.resolvedReferences, (resolvedReference) => {
    const { path, reference } = resolvedReference
    const record = RowText.namedRecordOf(referencedRecords, resolvedReference)
    return Option.map(
      RowText.referenceDisplayOf(referencedRecords, resolvedReference),
      ({ display, isDisplayOnly }): ReferenceMade => ({
        path,
        field: RowText.topLevelFieldOf(path),
        referencedType: Option.orElse(
          Option.map(record, ({ resourceType }) => resourceType),
          () => typeStatedBy(reference)
        ),
        display,
        state: record.pipe(
          Option.map(({ label }) => REFERENCED_RECORD_STATES[label]),
          Option.orElse(() => Option.liftPredicate(DISPLAY_ONLY_STATE, () => isDisplayOnly))
        ),
        record,
      })
    )
  })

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
  referencedRecords: RowText.ReferencedRecords,
  { plan, resolution }: Pick<Review, 'plan' | 'resolution'>,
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

/** How many records reference a record in one field of one type. */
interface ReferrerCount {
  readonly resourceType: string
  readonly field: string
  readonly records: number
}

/** `referrers` counted by their type and each field they reference in, in the order each first comes. */
const countsByFieldOf = (referrers: readonly Referrer[]): readonly ReferrerCount[] =>
  groupInOrder(
    referrers.flatMap(({ record, fields }) =>
      fields.map((field) => Data.struct({ resourceType: record.resourceType, field }))
    ),
    identity
  ).map(({ key, items }): ReferrerCount => ({ ...key, records: items.length }))

/** How many of `referrers` reference the record as their `subject`. */
const subjectReferrersIn = (referrers: readonly Referrer[]): number =>
  referrers.filter(({ fields }) => Arr.contains(fields, 'subject')).length

export { countsByFieldOf, referencesMadeBy, referrersOf, subjectReferrersIn }
export type { ReferenceMade, Referrer, ReferrerCount }
