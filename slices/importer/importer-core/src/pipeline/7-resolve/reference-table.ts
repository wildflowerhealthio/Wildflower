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

import { logicalReferenceOf } from './logical-reference-of.ts'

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
 * otherwise. `logicalReference` is the logical reference `reference` is.
 */
const stubDisplayLandingOf = (
  table: Type,
  reference: ReferenceType,
  logicalReference: Option.Option<LogicalReference.Type>
): ReferenceType =>
  pipe(
    Option.liftPredicate(reference, ({ display }) => display === null),
    Option.flatMap(() => logicalReference),
    Option.flatMap((unlinkedReference) =>
      HashMap.get(table.byLogicalReference, LogicalReference.key(unlinkedReference))
    ),
    Option.flatMap(displayIfStub),
    Option.map((display) => ({ ...reference, display })),
    Option.getOrElse(() => reference)
  )

/**
 * The literal the table's literal reference map resolves `reference` to,
 * as `LiteralReferenceMap.literalReferenceIfResolved` reads it: a logical
 * reference's literal target, or the literal a literal spelling a source URL
 * points at; `None` for any other. `logicalReference` is the logical
 * reference `reference` is.
 */
const literalIfResolved = (
  table: Type,
  reference: ReferenceType,
  logicalReference: Option.Option<LogicalReference.Type>
): Option.Option<string> =>
  reference.reference === null
    ? Option.flatMap(logicalReference, (unlinkedReference) =>
        LiteralReferenceMap.literalReferenceFor(table.literalReferenceMap, unlinkedReference)
      )
    : LiteralReferenceMap.literalReferenceForSourceUrl(
        table.literalReferenceMap,
        reference.reference
      )

/**
 * `reference` made literal where the table's literal reference map resolves
 * it ({@link literalIfResolved}: a logical reference with a literal target,
 * or a literal spelling a source URL with one), its `type`, `identifier` and
 * `display` kept; itself when the map resolves it to nothing or to the
 * literal it holds, as `resolveReferences` keeps it. `logicalReference` is
 * the logical reference `reference` is.
 */
const literalLandingOf = (
  table: Type,
  reference: ReferenceType,
  logicalReference: Option.Option<LogicalReference.Type>
): ReferenceType =>
  pipe(
    literalIfResolved(table, reference, logicalReference),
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
 *
 * @remarks
 * Both later steps read the logical reference the first step leaves: the
 * held reference's own (`logicalReferenceOf`) when that step leaves it as
 * it is, else that of the reference it just landed, which a stub's display
 * does not change.
 */
const referenceLandingOf = (table: Type, heldReference: ReferenceType): ReferenceType => {
  const provisionalLanded = provisionalLiteralLandingOf(table, heldReference)
  const logicalReference =
    provisionalLanded === heldReference
      ? logicalReferenceOf(heldReference)
      : LogicalReference.tryFromReference(provisionalLanded)
  return literalLandingOf(
    table,
    stubDisplayLandingOf(table, provisionalLanded, logicalReference),
    logicalReference
  )
}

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
 * The places of one resource a table lands, as the walk that resolved it
 * met them: each reference as the resource holds it, those inside what a
 * stub fills in included, and each `Attachment.url`.
 */
interface Places {
  readonly references: readonly ReferenceType[]
  readonly urls: readonly string[]
}

/** One reference of a resource as the resource holds it, beside the reference it lands on. */
interface ReferenceLanding {
  readonly heldReference: ReferenceType
  readonly landed: ReferenceType
}

/**
 * What a resource's places land on, as one string: each reference's
 * landing, each `Attachment.url`'s and its `meta.source`'s. Two are equal
 * exactly when every place lands on values equal to the other's.
 *
 * @remarks
 * A reference the table leaves as it is is written `null`, so only what
 * changes is spelled out. The comparison relies on every landing being a
 * plain decoded value, whose JSON spells all of it (a `URL` by its `href`).
 */
const landingsKeyOf = (
  references: readonly ReferenceLanding[],
  urls: readonly string[],
  source: Option.Option<MetaSource.Reference>
): string =>
  JSON.stringify([
    references.map(({ heldReference, landed }) => (landed === heldReference ? null : landed)),
    urls,
    Option.getOrNull(source),
  ])

/** What each of `places` of `resource`, and its `meta.source`, lands on by `table` ({@link landingsKeyOf}). */
const landingsOf = (table: Type, resource: FhirResource, places: Places): string =>
  landingsKeyOf(
    places.references.map((heldReference) => ({
      heldReference,
      landed: referenceLandingOf(table, heldReference),
    })),
    places.urls.map((url) => urlLandingOf(table, url)),
    sourceLandingOf(table, resource)
  )

/** A resource resolved by a table: the places its walk met, what they landed on ({@link landingsOf}), and the resource resolved. */
interface Resolution<TResource extends FhirResource> {
  readonly places: Places
  readonly landings: string
  readonly resolved: TResource
}

/**
 * `resource` resolved by `table` in one walk over its references and one
 * over its attachments, each place given what it lands on: a reference its
 * {@link referenceLandingOf}, the references inside what that gives it
 * included, an `Attachment.url` its {@link urlLandingOf}, and `meta.source`
 * its {@link sourceLandingOf}; beside the places the walks met.
 */
const resolvedByWalking = <TResource extends FhirResource>(
  table: Type,
  resource: TResource
): Resolution<TResource> => {
  const references: ReferenceLanding[] = []
  const urls: string[] = []
  const urlLandings: string[] = []
  const referencesLanded = ResourceReferences.mapReferences(resource, (heldReference) => {
    const landed = referenceLandingOf(table, heldReference)
    references.push({ heldReference, landed })
    return landed
  })
  const urlsLanded = ResourceAttachments.mapUrls(referencesLanded, (url) => {
    const landed = urlLandingOf(table, url)
    urls.push(url)
    urlLandings.push(landed)
    return landed
  })
  const source = sourceLandingOf(table, resource)
  return {
    places: { references: references.map(({ heldReference }) => heldReference), urls },
    landings: landingsKeyOf(references, urlLandings, source),
    resolved: Option.match(source, {
      onNone: () => urlsLanded,
      onSome: (landed) => MetaSource.stamp(urlsLanded, landed),
    }),
  }
}

/**
 * The last resolution of each resource resolved, by the resource.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link resolve}: a resource is never changed once made, so the places
 * its walk met stay its places, and an entry is collected with its
 * resource.
 */
const resolutions = new WeakMap<FhirResource, Resolution<FhirResource>>()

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
 * The same resource whose places all land on what they landed on when it
 * was last resolved, by this table or another, gives the same resolved
 * object: the walk would meet the same places and land them the same way
 * ({@link resolvedByWalking}).
 */
const resolve = <TResource extends FhirResource>(table: Type, resource: TResource): TResource => {
  const remembered = resolutions.get(resource)
  if (
    remembered !== undefined &&
    landingsOf(table, resource, remembered.places) === remembered.landings
  ) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- remembered under this very resource, whose type resolving keeps
    return remembered.resolved as TResource
  }
  const resolution = resolvedByWalking(table, resource)
  resolutions.set(resource, resolution)
  return resolution.resolved
}

export { Literal, literalReferenceFor, make, resolve, Stub }
export type { Target, Type }
