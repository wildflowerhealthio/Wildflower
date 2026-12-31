/**
 * A reference table: where a reference to each record of an import lands,
 * read through the plan's record key index by everything the import's
 * file-set records name a record by (a logical reference, a provisional literal, a
 * source URL), and the pass that resolves a resource by it.
 *
 * @packageDocumentation
 */
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LogicalReference,
  ReferenceRewrite,
  ResourceAttachments,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, Match, Option, pipe } from 'effect'

import { OnePerRecord, type RecordKey, RecordKeyIndex } from '../../domain/index.ts'
import * as ReferenceTarget from './reference-target.ts'

/**
 * Where a reference to each record of a plan lands for its choices, read
 * through the plan's record key index.
 *
 * - `recordKeyIndex`: which record a reference names, the same for every
 *   plan of one read (`ResolutionMemo.Type`'s).
 * - `targets`: each record's target (`ReferenceTarget.Type`), one per
 *   record of the plan, found by the record's key.
 * - `externalLinks`: the literal of the one server record found for each
 *   external reference, by `LogicalReference.key`.
 */
interface Type {
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly targets: OnePerRecord.Type<ReferenceTarget.Type>
  readonly externalLinks: HashMap.HashMap<LogicalReference.Key, string>
}

/**
 * The target of the record Place wrote under `provisionalLiteral`, when it
 * changes a reference (`ReferenceTarget.changesReference`); `None` when it
 * does not or no record is written under it.
 */
const provisionalLiteralTargetOf = (
  table: Type,
  provisionalLiteral: string
): Option.Option<ReferenceTarget.Type> =>
  RecordKeyIndex.recordKeyUnderProvisionalLiteral(table.recordKeyIndex, provisionalLiteral).pipe(
    Option.flatMap((key) => OnePerRecord.get(table.targets, key)),
    Option.filter(ReferenceTarget.changesReference)
  )

/** The literal a reference to the record of `key` lands on; `None` when it lands on a stub or nowhere. */
const literalReferenceOfRecord = (table: Type, key: RecordKey.Type): Option.Option<string> =>
  Option.flatMap(OnePerRecord.get(table.targets, key), ReferenceTarget.literalReferenceIfLiteral)

/**
 * The literal `url` lands on as a source URL: the one literal the records
 * read from it land on; `None` when it is not an absolute URL, names no
 * record with a literal target, or names records landing on several.
 */
const literalReferenceForSourceUrl = (table: Type, url: string): Option.Option<string> =>
  onlyElement(
    Arr.dedupe(
      Arr.filterMap(RecordKeyIndex.recordKeysUnderSourceUrl(table.recordKeyIndex, url), (key) =>
        literalReferenceOfRecord(table, key)
      )
    )
  )

/**
 * `heldReference`, which names a record by its provisional literal, landed on
 * `target`: the target's literal, or a stub by the record's type, its key
 * identifier when it has one, and its display, the reference's own `type`,
 * `identifier` and `display` kept where it has them; as it is for a target
 * that changes nothing.
 */
const provisionalLiteralLanded = (
  heldReference: ReferenceType,
  target: ReferenceTarget.Type
): ReferenceType =>
  Match.value(target).pipe(
    Match.tagsExhaustive({
      AsIs: () => heldReference,
      Literal: ({ literalReference }) => ({ ...heldReference, reference: literalReference }),
      Stub: ({ resourceType, keyIdentifier, display }) => ({
        ...heldReference,
        reference: null,
        type: heldReference.type ?? resourceType,
        identifier: heldReference.identifier ?? Option.getOrNull(keyIdentifier),
        display: heldReference.display ?? Option.getOrNull(display),
      }),
    })
  )

/** `resource` with each reference by a record's provisional literal landed ({@link provisionalLiteralLanded}). */
const withProvisionalLiteralsLanded = <TResource extends FhirResource>(
  table: Type,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    pipe(
      Option.fromNullable(heldReference.reference),
      Option.flatMap((provisionalLiteral) => provisionalLiteralTargetOf(table, provisionalLiteral)),
      Option.map((target) => provisionalLiteralLanded(heldReference, target)),
      Option.getOrElse(() => heldReference)
    )
  )

/**
 * `resource` with each logical reference to a record with a stub target
 * given the stub's display, when there is one, if it has no `display` of its
 * own.
 */
const withStubDisplays = <TResource extends FhirResource>(
  table: Type,
  holder: RecordKeyIndex.Holder,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    pipe(
      Option.liftPredicate(heldReference, ({ display }) => display === null),
      Option.flatMap(LogicalReference.tryFromReference),
      Option.flatMap((unlinkedReference) =>
        RecordKeyIndex.recordKeyNamedByLogicalReference(
          table.recordKeyIndex,
          holder,
          unlinkedReference
        )
      ),
      Option.flatMap((key) => OnePerRecord.get(table.targets, key)),
      Option.flatMap(ReferenceTarget.displayIfStub),
      Option.map((display) => ({ ...heldReference, display })),
      Option.getOrElse(() => heldReference)
    )
  )

/**
 * `resource` with its `meta.source`, the provisional literal of the source file it
 * was read from (`MetaSource.sourceOf`), stamped where that source file lands
 * when it lands on a literal; otherwise as it is.
 */
const withSourceLanded = <TResource extends FhirResource>(
  table: Type,
  resource: TResource
): TResource =>
  pipe(
    MetaSource.sourceOf(resource),
    Option.flatMap((source) => provisionalLiteralTargetOf(table, source)),
    Option.flatMap(ReferenceTarget.literalReferenceIfLiteral),
    Option.filter(MetaSource.isReference),
    Option.map((landed) => MetaSource.stamp(resource, landed)),
    Option.getOrElse(() => resource)
  )

/** The one literal every record of `recordKeys` lands on; `None` when one of them lands on none, or they land on several. */
const literalReferenceOfAll = (
  table: Type,
  recordKeys: Arr.NonEmptyReadonlyArray<RecordKey.Type>
): Option.Option<string> =>
  Option.all(recordKeys.map((key) => literalReferenceOfRecord(table, key))).pipe(
    Option.flatMap((literalReferences) => onlyElement(Arr.dedupe(literalReferences)))
  )

/**
 * The literal reference `table` lands `logicalReference`, held by `holder`,
 * on. `None` when it lands on a stub or nowhere.
 *
 * - It names a record: that record's literal target.
 * - It is one of several records': the one literal they all land on, as they
 *   do once all go into one record ({@link literalReferenceOfAll}). While
 *   they do not, it stays as written.
 * - Else the link of the external reference it is.
 */
const literalReferenceFor = (
  table: Type,
  holder: RecordKeyIndex.Holder,
  logicalReference: LogicalReference.Type
): Option.Option<string> => {
  const recordKeyNamed = RecordKeyIndex.recordKeyNamedByLogicalReference(
    table.recordKeyIndex,
    holder,
    logicalReference
  )
  if (Option.isSome(recordKeyNamed)) return literalReferenceOfRecord(table, recordKeyNamed.value)

  const recordKeysSharing = RecordKeyIndex.recordKeysSharing(
    table.recordKeyIndex,
    holder,
    logicalReference
  )
  return Arr.isNonEmptyReadonlyArray(recordKeysSharing)
    ? literalReferenceOfAll(table, recordKeysSharing)
    : HashMap.get(table.externalLinks, LogicalReference.key(logicalReference))
}

/**
 * The literal `heldReference`, held by `holder`, lands on: for a literal reference, its
 * literal as a source URL ({@link literalReferenceForSourceUrl}); for a
 * logical one, {@link literalReferenceFor}. `None` for any other reference.
 */
const literalReferenceIfLanded = (
  table: Type,
  holder: RecordKeyIndex.Holder,
  heldReference: ReferenceType
): Option.Option<string> =>
  heldReference.reference === null
    ? Option.flatMap(LogicalReference.tryFromReference(heldReference), (unlinkedReference) =>
        literalReferenceFor(table, holder, unlinkedReference)
      )
    : literalReferenceForSourceUrl(table, heldReference.reference)

/**
 * `resource` with each reference that lands on a literal
 * ({@link literalReferenceIfLanded}) made literal, its `type`, `identifier`
 * and `display` kept (`ReferenceRewrite`), and each `Attachment.url` that
 * is a source URL with a literal target pointed at it.
 */
const withLiteralsLanded = <TResource extends FhirResource>(
  table: Type,
  holder: RecordKeyIndex.Holder,
  resource: TResource
): TResource =>
  ResourceAttachments.mapUrls(
    ReferenceRewrite.apply(
      resource,
      ReferenceRewrite.fromLookup((heldReference) =>
        literalReferenceIfLanded(table, holder, heldReference)
      )
    ),
    (url) => Option.getOrElse(literalReferenceForSourceUrl(table, url), () => url)
  )

/**
 * `resource`, held by `holder`, with its references resolved by `table`, in
 * four passes:
 *
 * 1. Each reference by a record's provisional literal lands where the
 *    record's target says.
 * 2. Each logical one to a stub gets its display.
 * 3. Each logical one with a literal target, and every `Attachment.url` or
 *    literal that is a source URL with a literal target, is made literal
 *    ({@link withLiteralsLanded}). A reference pass 1 made a stub is looked
 *    up again here, by its identifier.
 * 4. Its `meta.source` lands with its source file.
 *
 * Every other reference stays as it is.
 */
const resolve = <TResource extends FhirResource>(
  table: Type,
  holder: RecordKeyIndex.Holder,
  resource: TResource
): TResource =>
  withSourceLanded(
    table,
    withLiteralsLanded(
      table,
      holder,
      withStubDisplays(table, holder, withProvisionalLiteralsLanded(table, resource))
    )
  )

export { literalReferenceFor, resolve }
export type { Type }
