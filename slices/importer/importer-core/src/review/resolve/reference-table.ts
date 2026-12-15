/**
 * A reference table: where a reference to each record of an import lands,
 * read through the plan's record key index by everything the import's
 * file-set records name a record by (a logical reference, a provisional literal, a
 * source URL), and the pass that resolves a resource by it.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference, ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LogicalReference,
  ReferenceRewrite,
  ResourceAttachments,
  ResourceReferences,
  type ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Equal, type Equivalence, HashMap, Match, Option, pipe } from 'effect'

import type { RecordKey } from '../../domain/index.ts'
import * as RecordKeyIndex from './record-key-index.ts'

/**
 * Where a reference to one record lands: a literal reference to the record
 * under the id its choice adds it under, or a name-only stub (its `type`,
 * `identifier` and `display`, no literal) shown as `display`, when there is
 * one, if the reference has no `display` of its own.
 *
 * @remarks
 * A stub names the record by `resourceType` and, when it has one, its
 * `keyIdentifier`, when a reference named it by its provisional literal. A record
 * with no key identifier is named by its type and display alone: nothing is
 * written under its provisional literal, so the literal is never kept.
 * A reference with no target in the table is left as it is.
 */
type Target = Data.TaggedEnum<{
  Literal: { readonly literalReference: string }
  Stub: {
    readonly resourceType: ResourceType.Type
    readonly keyIdentifier: Option.Option<IdentifierAndReference.QualifiedIdentifierType>
    readonly display: Option.Option<string>
  }
}>

const { Literal, Stub } = Data.taggedEnum<Target>()

/**
 * Two targets are one when they say the same thing: the same literal, or
 * stubs equal part for part (`Equal`).
 *
 * @remarks
 * Two literals compare by their text alone, without hashing either: a plan
 * of thousands of records compares one per record on every choice
 * (`ResolutionMemo.heldTargetOf`).
 */
const equivalence: Equivalence.Equivalence<Target> = (left, right) =>
  left._tag === 'Literal' && right._tag === 'Literal'
    ? left.literalReference === right.literalReference
    : Equal.equals(left, right)

/**
 * Where a reference to each record of a plan lands for its choices, read
 * through the plan's record key index.
 *
 * - `recordKeyIndex`: which record a reference names, the same for every
 *   plan of one read (`ResolutionMemo.Type`'s).
 * - `targets`: where a reference to each record with a choice lands, by
 *   its key. A record with no choice has none, so a reference to it stays
 *   as it is.
 * - `externalLinks`: the literal of the one server record found for each
 *   external reference, by `LogicalReference.key`.
 */
interface Type {
  readonly recordKeyIndex: RecordKeyIndex.Type
  readonly targets: HashMap.HashMap<RecordKey.Type, Target>
  readonly externalLinks: HashMap.HashMap<LogicalReference.Key, string>
}

/** `target`'s literal reference; `None` for a stub. */
const literalReferenceIfLiteral = (target: Target): Option.Option<string> =>
  target._tag === 'Literal' ? Option.some(target.literalReference) : Option.none()

/** What `target` shows when it is a stub with something to show; `None` for a literal. */
const displayIfStub = (target: Target): Option.Option<string> =>
  target._tag === 'Stub' ? target.display : Option.none()

/**
 * The target of the last record, in plan order, that Place wrote under
 * `provisionalLiteral` and that has one; `None` when none has.
 *
 * @remarks
 * Two records share a provisional literal only when one file is picked
 * twice (#1555). The record a reference names by it is the first
 * (`RecordKeyIndex.namedRecordKeysIn`).
 */
const provisionalLiteralTargetOf = (
  table: Type,
  provisionalLiteral: string
): Option.Option<Target> =>
  Arr.findLast(
    RecordKeyIndex.recordKeysUnderProvisionalLiteral(table.recordKeyIndex, provisionalLiteral),
    (key) => HashMap.get(table.targets, key)
  )

/** The literal a reference to the record of `key` lands on; `None` when it lands on a stub or nowhere. */
const literalReferenceOfRecord = (table: Type, key: RecordKey.Type): Option.Option<string> =>
  Option.flatMap(HashMap.get(table.targets, key), literalReferenceIfLiteral)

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
 * `identifier` and `display` kept where it has them.
 */
const provisionalLiteralLanded = (heldReference: ReferenceType, target: Target): ReferenceType =>
  Match.value(target).pipe(
    Match.tagsExhaustive({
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
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    pipe(
      Option.liftPredicate(heldReference, ({ display }) => display === null),
      Option.flatMap(LogicalReference.tryFromReference),
      Option.flatMap((unlinkedReference) =>
        RecordKeyIndex.recordKeyNamedByLogicalReference(table.recordKeyIndex, unlinkedReference)
      ),
      Option.flatMap((key) => HashMap.get(table.targets, key)),
      Option.flatMap(displayIfStub),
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
    Option.flatMap(literalReferenceIfLiteral),
    Option.filter(MetaSource.isReference),
    Option.map((landed) => MetaSource.stamp(resource, landed)),
    Option.getOrElse(() => resource)
  )

/**
 * The literal reference `table` lands `logicalReference` on: when it names
 * a record, that record's literal target; otherwise the link of the
 * external reference it is. `None` when it lands on a stub or nowhere.
 */
const literalReferenceFor = (
  table: Type,
  logicalReference: LogicalReference.Type
): Option.Option<string> =>
  RecordKeyIndex.recordKeyNamedByLogicalReference(table.recordKeyIndex, logicalReference).pipe(
    Option.match({
      onSome: (key) => literalReferenceOfRecord(table, key),
      onNone: () => HashMap.get(table.externalLinks, LogicalReference.key(logicalReference)),
    })
  )

/**
 * The literal `heldReference` lands on: for a literal reference, its
 * literal as a source URL ({@link literalReferenceForSourceUrl}); for a
 * logical one, {@link literalReferenceFor}. `None` for any other reference.
 */
const literalReferenceIfLanded = (
  table: Type,
  heldReference: ReferenceType
): Option.Option<string> =>
  heldReference.reference === null
    ? Option.flatMap(LogicalReference.tryFromReference(heldReference), (unlinkedReference) =>
        literalReferenceFor(table, unlinkedReference)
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
  resource: TResource
): TResource =>
  ResourceAttachments.mapUrls(
    ReferenceRewrite.apply(
      resource,
      ReferenceRewrite.fromLookup((heldReference) => literalReferenceIfLanded(table, heldReference))
    ),
    (url) => Option.getOrElse(literalReferenceForSourceUrl(table, url), () => url)
  )

/**
 * `resource` with its references resolved by `table`, in four passes:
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
const resolve = <TResource extends FhirResource>(table: Type, resource: TResource): TResource =>
  withSourceLanded(
    table,
    withLiteralsLanded(
      table,
      withStubDisplays(table, withProvisionalLiteralsLanded(table, resource))
    )
  )

export { equivalence, Literal, literalReferenceFor, resolve, Stub }
export type { Target, Type }
