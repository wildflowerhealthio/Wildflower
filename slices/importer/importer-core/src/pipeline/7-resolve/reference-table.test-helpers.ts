import { resolveReferences } from '@wildflowerhealthio/fhir-r4-adoption'
import type { ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  LogicalReference,
  ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { MetaSource } from '@wildflowerhealthio/importer-fundamentals'
import { HashMap, Match, Option, pipe } from 'effect'

import type * as ReferenceTable from './reference-table.ts'

/**
 * The oracle for resolving a resource by a reference table: the table's
 * rules as four whole passes over the resource, one after another, each
 * seeing what the one before it left. `ReferenceTable.resolve` must give
 * what this gives for every resource and table.
 */

const literalReferenceIfLiteral = (target: ReferenceTable.Target): Option.Option<string> =>
  target._tag === 'Literal' ? Option.some(target.literalReference) : Option.none()

const displayIfStub = (target: ReferenceTable.Target): Option.Option<string> =>
  target._tag === 'Stub' ? target.display : Option.none()

const provisionalLiteralLanded = (
  heldReference: ReferenceType,
  target: ReferenceTable.Target
): ReferenceType =>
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

/** The first pass: each reference by a record's provisional literal landed on its target. */
const withProvisionalLiteralsLanded = <TResource extends FhirResource>(
  table: ReferenceTable.Type,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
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
  )

/** The second pass: each logical reference to a stub with a display given it, when it has none. */
const withStubDisplays = <TResource extends FhirResource>(
  table: ReferenceTable.Type,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    pipe(
      Option.liftPredicate(heldReference, ({ display }) => display === null),
      Option.flatMap(LogicalReference.tryFromReference),
      Option.flatMap((unlinkedReference) =>
        HashMap.get(table.byLogicalReference, LogicalReference.key(unlinkedReference))
      ),
      Option.flatMap(displayIfStub),
      Option.map((display) => ({ ...heldReference, display })),
      Option.getOrElse(() => heldReference)
    )
  )

/** The fourth pass: `meta.source` stamped where its source file lands on a literal. */
const withSourceLanded = <TResource extends FhirResource>(
  table: ReferenceTable.Type,
  resource: TResource
): TResource =>
  pipe(
    MetaSource.sourceOf(resource),
    Option.flatMap((source) => HashMap.get(table.byProvisionalLiteral, source)),
    Option.flatMap(literalReferenceIfLiteral),
    Option.filter(MetaSource.isReference),
    Option.match({
      onNone: () => resource,
      onSome: (landed) => MetaSource.stamp(resource, landed),
    })
  )

/**
 * `resource` resolved by `table` in four passes: provisional literals
 * landed, stub displays given, `resolveReferences` through the table's
 * literal reference map (the third), and `meta.source` landed.
 */
const resolvedByFourPasses = <TResource extends FhirResource>(
  table: ReferenceTable.Type,
  resource: TResource
): TResource =>
  withSourceLanded(
    table,
    resolveReferences(
      table.literalReferenceMap,
      withStubDisplays(table, withProvisionalLiteralsLanded(table, resource))
    )
  )

export { resolvedByFourPasses }
