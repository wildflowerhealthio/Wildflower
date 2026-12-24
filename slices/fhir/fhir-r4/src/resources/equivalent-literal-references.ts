/**
 * Equivalent literal references: the literal references that name one
 * thing, held as one set per thing. Two literals in one set name the same
 * thing, however each is spelt.
 *
 * @packageDocumentation
 */
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, HashSet, Option, Order, pipe, Record } from 'effect'

import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResource } from './fhir-resource.ts'
import * as LogicalReference from './logical-reference.ts'
import * as ResourceReferences from './resource-references.ts'

/**
 * Under each literal reference that names one thing, the set of every
 * literal reference that names that thing, itself among them. Every literal
 * of a set holds the same set, and no two sets overlap ({@link make}).
 */
type Type = HashMap.HashMap<string, HashSet.HashSet<string>>

/**
 * One literal reference that names a thing, beside the key of that thing:
 * any string its caller gives every claim to one thing and to no other.
 */
type Claim = readonly [literal: string, keyOfNamed: string]

/** The claims among `claims` whose literal is claimed under one key alone, one per literal. */
const uncontested = (claims: readonly Claim[]): readonly Claim[] =>
  pipe(
    claims,
    Arr.groupBy(([literal]) => literal),
    Record.toEntries,
    Arr.filterMap(([literal, claimsOfLiteral]) =>
      Option.map(
        onlyElement(Arr.dedupe(claimsOfLiteral.map(([, keyOfNamed]) => keyOfNamed))),
        (keyOfNamed): Claim => [literal, keyOfNamed]
      )
    )
  )

/** The set of each key in `claims`: every literal claimed under it. */
const setsOf = (claims: readonly Claim[]): readonly HashSet.HashSet<string>[] =>
  pipe(
    claims,
    Arr.groupBy(([, keyOfNamed]) => keyOfNamed),
    Record.toEntries,
    Arr.map(([, claimsUnderIt]) => HashSet.fromIterable(claimsUnderIt.map(([literal]) => literal)))
  )

/**
 * The equivalent literal references `claims` make: the literals claimed
 * under one key are one set. A literal claimed under two keys is in neither
 * set, so no two sets overlap.
 */
const make = (claims: readonly Claim[]): Type =>
  HashMap.fromIterable(
    setsOf(uncontested(claims)).flatMap((equivalents) =>
      Arr.fromIterable(equivalents).map((literal) => [literal, equivalents] as const)
    )
  )

/**
 * Every literal reference that names the thing `literal` names, `literal`
 * among them; `literal` alone when it is in no set.
 */
const equivalentsOf = (
  equivalentLiteralReferences: Type,
  literal: string
): HashSet.HashSet<string> =>
  Option.getOrElse(HashMap.get(equivalentLiteralReferences, literal), () => HashSet.make(literal))

/** Whether `heldReference` names its target by a type and a qualified identifier. */
const namesByIdentifier = (heldReference: ReferenceType): boolean =>
  Option.isSome(LogicalReference.tryFromReference({ ...heldReference, reference: null }))

/** The one spelling every literal of `equivalents` is compared under: the first of them in string order. */
const unifiedSpellingOf = (equivalents: HashSet.HashSet<string>): Option.Option<string> =>
  Arr.match(Arr.fromIterable(equivalents), {
    onEmpty: () => Option.none(),
    onNonEmpty: (literals) => Option.some(Arr.min(literals, Order.string)),
  })

/**
 * `heldReference` with its spelling unified, so two references naming one
 * thing are equal:
 * - one naming its target by a type and a qualified identifier, without its
 *   literal and its `display`, so a stored resource's and an incoming one's
 *   agree;
 * - one that is only a `display`, as it is;
 * - one naming its target by a literal alone, under the one spelling of the
 *   literals equivalent to it ({@link equivalentsOf},
 *   {@link unifiedSpellingOf}), without its `display`.
 *
 * @remarks
 * FHIR's `display` is a text alternative to the reference, not what it points
 * at, so a stub written with a display another reference lacks is the same
 * reference.
 */
const withSpellingUnified = (
  equivalentLiteralReferences: Type,
  heldReference: ReferenceType
): ReferenceType => {
  if (namesByIdentifier(heldReference)) {
    return { ...heldReference, reference: null, display: null }
  }
  const literal = heldReference.reference
  if (literal === null) {
    return heldReference
  }
  return {
    ...heldReference,
    reference: pipe(
      equivalentsOf(equivalentLiteralReferences, literal),
      unifiedSpellingOf,
      Option.getOrElse(() => literal)
    ),
    display: null,
  }
}

/**
 * `resource` with the spelling of every reference it holds unified
 * ({@link withSpellingUnified}): two resources so rewritten hold equal
 * references wherever theirs name one thing.
 */
const withReferenceSpellingsUnified = <TResource extends FhirResource>(
  equivalentLiteralReferences: Type,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    withSpellingUnified(equivalentLiteralReferences, heldReference)
  )

export { equivalentsOf, make, withReferenceSpellingsUnified }
export type { Claim, Type }
