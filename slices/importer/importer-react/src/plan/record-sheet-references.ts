/**
 * Sheet references: what a record's sheet reads of the references between
 * its record and the others of the plan, off the plan and its resolution.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  LogicalReference,
  ResourceReferences,
  ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  PlanEntry,
  type RecordKey,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Equal, HashMap, identity, Option } from 'effect'

import * as RowText from './row-text.ts'

/**
 * The key of the record of the import each logical reference names, by
 * `LogicalReference.key`: the plan's record references' `named`, which the
 * plan counts a record's referrers by and lands each reference by.
 */
type NamedRecordKeys = HashMap.HashMap<LogicalReference.Key, RecordKey.Type>

/** The key of the record each logical reference names, as `recordReferences` names them ({@link NamedRecordKeys}). */
const namedRecordKeysOf = (recordReferences: RecordReferences.Type): NamedRecordKeys =>
  HashMap.fromIterable(
    recordReferences.named.map(
      ({ logicalReference, key }) => [LogicalReference.key(logicalReference), key] as const
    )
  )

/**
 * The record of the import `heldReference` names, a reference as its
 * record states it, before it is resolved: by its literal, a record's
 * provisional literal or where a record is written or linked; else by its
 * logical reference, the record the plan says it names
 * (`namedRecordKeys`). `None` when it names none of them.
 *
 * @remarks
 * Several records of the import can carry one identifier, and the plan
 * names at most one of them by it. Several can merge into one existing
 * record, and a resolved reference then names them all alike. So the
 * record a reference was written for is read off the reference as held,
 * by the plan's own naming.
 */
const recordNamedByHeld = (
  namedRecordKeys: NamedRecordKeys,
  referencedRecords: RowText.ReferencedRecords,
  heldReference: ReferenceType
): Option.Option<RowText.ReferencedRecord> =>
  Option.fromNullable(heldReference.reference).pipe(
    Option.flatMap((literal) => HashMap.get(referencedRecords.byLiteral, literal)),
    Option.orElse(() =>
      LogicalReference.tryFromReference(heldReference).pipe(
        Option.flatMap((unlinkedReference) =>
          HashMap.get(namedRecordKeys, LogicalReference.key(unlinkedReference))
        ),
        Option.flatMap((key) => HashMap.get(referencedRecords.byKey, key))
      )
    )
  )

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
 * holds them: every one with something to show, the ones its row's detail
 * lists.
 *
 * @remarks
 * Which record of the import a reference names is read off the record's
 * resource as reviewed, before its references are resolved
 * ({@link recordNamedByHeld}). A reference that names none shows what its
 * resolved self shows (`RowText.referenceDisplayOf`).
 */
const referencesMadeBy = (
  namedRecordKeys: NamedRecordKeys,
  referencedRecords: RowText.ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): readonly ReferenceMade[] => {
  const resolvedByPath = HashMap.fromIterable(
    resolved.resolvedReferences.map(({ path, reference }) => [path, reference] as const)
  )
  return Arr.filterMap(
    ResourceReferences.collect(PlanEntry.reviewedResourceOf(resolved.entry)),
    ({ path, reference }) => {
      const record = recordNamedByHeld(namedRecordKeys, referencedRecords, reference)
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

/** A record that references another, and the top-level fields it does so in, in the order its resource holds them. */
interface Referrer {
  readonly record: RowText.ReferencedRecord
  readonly fields: Arr.NonEmptyReadonlyArray<string>
}

/**
 * The top-level fields of `referrer`'s resource as reviewed that hold a
 * reference naming the record under `key`, each once, in the order the
 * resource holds them.
 */
const fieldsNaming = (
  namedRecordKeys: NamedRecordKeys,
  referencedRecords: RowText.ReferencedRecords,
  key: RecordKey.Type,
  referrer: PlanEntry.Type
): readonly string[] =>
  Arr.dedupe(
    Arr.filterMap(
      ResourceReferences.collect(PlanEntry.reviewedResourceOf(referrer)),
      ({ path, reference }) =>
        recordNamedByHeld(namedRecordKeys, referencedRecords, reference).pipe(
          Option.filter((named) => Equal.equals(named.key, key)),
          Option.map(() => RowText.topLevelFieldOf(path))
        )
    )
  )

/**
 * The records of `review`'s plan that reference the record under `key`
 * (`RecordReferences.referrersOf`, the referrers the cards and rows count),
 * in plan order, each once, with the fields it does so in.
 *
 * @remarks
 * The fields are read off the referrer's resource as reviewed, before its
 * references are resolved, as {@link referencesMadeBy} reads the record a
 * reference names ({@link recordNamedByHeld}). A referrer whose resource as
 * reviewed no longer holds the reference, once the reviewer edits it out,
 * is left out.
 */
const referrersOf = (
  namedRecordKeys: NamedRecordKeys,
  referencedRecords: RowText.ReferencedRecords,
  { plan }: Pick<Review, 'plan'>,
  key: RecordKey.Type
): readonly Referrer[] => {
  const entriesByKey = HashMap.fromIterable(
    plan.entries.map((entry) => [entry.record.key, entry] as const)
  )
  return Arr.filterMap(RecordReferences.referrersOf(plan.recordReferences, key), (referrerKey) =>
    Option.all({
      record: HashMap.get(referencedRecords.byKey, referrerKey),
      fields: HashMap.get(entriesByKey, referrerKey).pipe(
        Option.map((referrer) => fieldsNaming(namedRecordKeys, referencedRecords, key, referrer)),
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

export { countsByFieldOf, namedRecordKeysOf, referencesMadeBy, referrersOf, subjectReferrersIn }
export type { NamedRecordKeys, ReferenceMade, Referrer, ReferrerCount }
