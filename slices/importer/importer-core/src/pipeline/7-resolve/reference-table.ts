/**
 * A reference table: where a reference to each record of an import lands,
 * by every spelling the import's copies name a record by, and the pass that
 * resolves a resource by it.
 *
 * @packageDocumentation
 */
import { LiteralReferenceMap } from '@wildflowerhealthio/fhir-r4-adoption'
import type { IdentifierAndReference, ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LogicalReference,
  ResourceAttachments,
  ResourceReferences,
  type ResourceType,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, HashMap, Match, Option, pipe } from 'effect'

/**
 * Where a reference to one record lands: a literal reference to where the
 * record is written or linked, or a name-only stub (its `type`, `identifier`
 * and `display`, no literal) shown as `display`, when there is one, if the
 * reference has no `display` of its own.
 *
 * @remarks
 * A stub names the record by `resourceType` and, when it has one, its
 * `keyIdentifier`, when a reference spelled it by its provisional literal. A record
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
 * Each record's target by the spellings a reference names it by: a logical
 * reference (by `LogicalReference.key`), the literal Place wrote
 * it under, and, through `fhir-r4-adoption`'s literal reference map, the literal
 * targets of logical references and of the URLs a source served records at.
 */
interface Type {
  readonly byLogicalReference: HashMap.HashMap<LogicalReference.Key, Target>
  readonly byProvisionalLiteral: HashMap.HashMap<string, Target>
  readonly literalReferenceMap: LiteralReferenceMap.Type
}

/** `target`'s literal reference; `None` for a stub. */
const literalReferenceIfLiteral = (target: Target): Option.Option<string> =>
  target._tag === 'Literal' ? Option.some(target.literalReference) : Option.none()

/** What `target` shows when it is a stub with something to show; `None` for a literal. */
const displayIfStub = (target: Target): Option.Option<string> =>
  target._tag === 'Stub' ? target.display : Option.none()

/**
 * The table of the targets of `logicalReferences`, of `provisionalLiterals` and of
 * `sourceUrls`, each spelling beside the target a reference spelling it
 * lands on.
 *
 * @remarks
 * A source URL with a stub target is left out: an `Attachment.url` or a
 * reference spelling it keeps the source's URL.
 */
const make = ({
  logicalReferences,
  provisionalLiterals,
  sourceUrls,
}: {
  readonly logicalReferences: readonly {
    readonly logicalReference: LogicalReference.Type
    readonly target: Target
  }[]
  readonly provisionalLiterals: readonly {
    readonly provisionalLiteral: string
    readonly target: Target
  }[]
  readonly sourceUrls: readonly { readonly sourceUrl: URL; readonly target: Target }[]
}): Type => ({
  byLogicalReference: HashMap.fromIterable(
    logicalReferences.map(
      ({ logicalReference, target }) => [LogicalReference.key(logicalReference), target] as const
    )
  ),
  byProvisionalLiteral: HashMap.fromIterable(
    provisionalLiterals.map(
      ({ provisionalLiteral, target }) => [provisionalLiteral, target] as const
    )
  ),
  literalReferenceMap: LiteralReferenceMap.of(
    Arr.filterMap(logicalReferences, ({ logicalReference, target }) =>
      Option.map(literalReferenceIfLiteral(target), (literalReference) => ({
        logicalReference,
        literalReference,
      }))
    ),
    Arr.filterMap(sourceUrls, ({ sourceUrl, target }) =>
      Option.map(literalReferenceIfLiteral(target), (literalReference) => ({
        sourceUrl,
        literalReference,
      }))
    )
  ),
})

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

/**
 * Where `heldReference` lands when it names a record by its provisional
 * literal ({@link provisionalLiteralLanded}); itself for any other reference.
 */
const provisionalLiteralLandingOf = (table: Type, heldReference: ReferenceType): ReferenceType =>
  pipe(
    Option.fromNullable(heldReference.reference),
    Option.flatMap((provisionalLiteral) =>
      HashMap.get(table.byProvisionalLiteral, provisionalLiteral)
    ),
    Option.match({
      onNone: () => heldReference,
      onSome: (target) => provisionalLiteralLanded(heldReference, target),
    })
  )

/**
 * `reference` given the display of the stub a logical reference to a record
 * lands on, when there is one, if it has no `display` of its own; itself
 * otherwise.
 */
const stubDisplayLandingOf = (table: Type, reference: ReferenceType): ReferenceType =>
  pipe(
    Option.liftPredicate(reference, ({ display }) => display === null),
    Option.flatMap(LogicalReference.tryFromReference),
    Option.flatMap((unlinkedReference) =>
      HashMap.get(table.byLogicalReference, LogicalReference.key(unlinkedReference))
    ),
    Option.flatMap(displayIfStub),
    Option.map((display) => ({ ...reference, display })),
    Option.getOrElse(() => reference)
  )

/**
 * `reference` made literal where the table's literal reference map resolves
 * it (`LiteralReferenceMap.literalReferenceIfResolved`: a logical reference
 * with a literal target, or a literal spelling a source URL with one), its
 * `type`, `identifier` and `display` kept; itself when the map resolves it
 * to nothing or to the literal it holds, as `resolveReferences` keeps it.
 */
const literalLandingOf = (table: Type, reference: ReferenceType): ReferenceType =>
  pipe(
    LiteralReferenceMap.literalReferenceIfResolved(table.literalReferenceMap, reference),
    Option.filter((literal) => literal !== reference.reference),
    Option.match({
      onNone: () => reference,
      onSome: (literal) => ({ ...reference, reference: literal }),
    })
  )

/**
 * The reference `heldReference` lands on: by a record's provisional literal
 * where the record's target says ({@link provisionalLiteralLandingOf}), then
 * given a stub's display ({@link stubDisplayLandingOf}), then made literal
 * where it has a literal target ({@link literalLandingOf}); itself, the same
 * object, when the table changes none of it.
 */
const referenceLandingOf = (table: Type, heldReference: ReferenceType): ReferenceType =>
  literalLandingOf(
    table,
    stubDisplayLandingOf(table, provisionalLiteralLandingOf(table, heldReference))
  )

/**
 * The URL an `Attachment.url` lands on: the literal its source URL's record
 * lands on (`LiteralReferenceMap.literalReferenceForSourceUrl`), else `url`
 * itself.
 */
const urlLandingOf = (table: Type, url: string): string =>
  Option.getOrElse(
    LiteralReferenceMap.literalReferenceForSourceUrl(table.literalReferenceMap, url),
    () => url
  )

/**
 * Where `resource`'s `meta.source`, the provisional literal of the source
 * file it was read from (`MetaSource.sourceOf`), lands: that source file's
 * literal when it lands on one; `None` when it names no source file or its
 * source file lands on a stub or nowhere.
 */
const sourceLandingOf = (
  table: Type,
  resource: FhirResource
): Option.Option<MetaSource.Reference> =>
  pipe(
    MetaSource.sourceOf(resource),
    Option.flatMap((source) => HashMap.get(table.byProvisionalLiteral, source)),
    Option.flatMap(literalReferenceIfLiteral),
    Option.filter(MetaSource.isReference)
  )

/**
 * The literal reference `table` lands `logicalReference` on: `None` when it
 * lands on a stub or nowhere, or on several literals that disagree
 * (`LiteralReferenceMap.literalReferenceFor`).
 */
const literalReferenceFor = (
  table: Type,
  logicalReference: LogicalReference.Type
): Option.Option<string> =>
  LiteralReferenceMap.literalReferenceFor(table.literalReferenceMap, logicalReference)

/**
 * `resource` with its references resolved by `table`: each by a record's
 * provisional literal landed where the record's target says; each logical one to
 * a stub given its display; each logical one with a literal target made
 * literal, and every `Attachment.url` or literal spelling a source URL with
 * a literal target pointed at it (as `resolveReferences`, the pass a file set
 * is adopted by, does); its `meta.source` landed with its source file; every
 * other reference as it is.
 *
 * @remarks
 * One walk over the resource's references and one over its attachments,
 * each place given what it lands on: a reference its
 * {@link referenceLandingOf}, the references inside what that gives it
 * included, an `Attachment.url` its {@link urlLandingOf}, and `meta.source`
 * its {@link sourceLandingOf}.
 */
const resolve = <TResource extends FhirResource>(table: Type, resource: TResource): TResource => {
  const referencesLanded = ResourceReferences.mapReferences(resource, (heldReference) =>
    referenceLandingOf(table, heldReference)
  )
  const urlsLanded = ResourceAttachments.mapUrls(referencesLanded, (url) =>
    urlLandingOf(table, url)
  )
  return Option.match(sourceLandingOf(table, resource), {
    onNone: () => urlsLanded,
    onSome: (landed) => MetaSource.stamp(urlsLanded, landed),
  })
}

export { Literal, literalReferenceFor, make, resolve, Stub }
export type { Target, Type }
