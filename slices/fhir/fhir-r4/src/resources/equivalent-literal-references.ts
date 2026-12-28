/**
 * Equivalent literal references: which literal references are to be
 * compared as equal, though spelt differently, because a caller says they
 * name the same thing.
 *
 * @remarks
 * The caller says so in claims (`LiteralReferenceClaim.Type`). A claim is a
 * literal reference beside the key of the thing it names. Two literals are
 * equivalent when each is claimed under exactly one key, and it is the
 * same key. A literal claimed under two keys is equivalent to no other: it
 * is not known which thing it names. A literal nobody claims is equivalent
 * only to itself.
 *
 * @packageDocumentation
 */
import { Array as Arr, HashMap, HashSet, Option, Order, pipe, Record } from 'effect'

import {
  referenceWithoutLiteral,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResource } from './fhir-resource.ts'
import * as LiteralReferenceClaim from './literal-reference-claim.ts'
import * as LogicalReference from './logical-reference.ts'
import * as ResourceReferences from './resource-references.ts'

/**
 * Under each literal claimed under exactly one key, the set of every
 * literal equivalent to it, itself among them: those claimed under that
 * key and no other. Every literal of a set holds the same set, and no two
 * sets overlap ({@link make}). A literal claimed under two keys, or under
 * none, is absent.
 */
type Type = HashMap.HashMap<string, HashSet.HashSet<string>>

/**
 * The equivalent literal references `claims` make: the literals claimed
 * under one key are one set. A literal claimed under two keys is in neither
 * set, so no two sets overlap.
 */
const make = (claims: readonly LiteralReferenceClaim.Type[]): Type =>
  pipe(
    LiteralReferenceClaim.uncontested(claims),
    LiteralReferenceClaim.literalsByKeyOfNamed,
    Record.values,
    Arr.flatMap((literals) => {
      const equivalents = HashSet.fromIterable(literals)
      return literals.map((literal) => [literal, equivalents] as const)
    }),
    HashMap.fromIterable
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
  pipe(heldReference, referenceWithoutLiteral, LogicalReference.tryFromReference, Option.isSome)

/** The one spelling every literal of `equivalents` is compared under: the first of them in string order. */
const unifiedSpellingOf = (equivalents: HashSet.HashSet<string>): Option.Option<string> =>
  Arr.match(Arr.fromIterable(equivalents), {
    onEmpty: () => Option.none(),
    onNonEmpty: (literals) => Option.some(Arr.min(literals, Order.string)),
  })

/**
 * `heldReference` with its spelling unified, so two equivalent references
 * are equal:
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
 * references wherever theirs are equivalent.
 */
const withReferenceSpellingsUnified = <TResource extends FhirResource>(
  equivalentLiteralReferences: Type,
  resource: TResource
): TResource =>
  ResourceReferences.mapReferences(resource, (heldReference) =>
    withSpellingUnified(equivalentLiteralReferences, heldReference)
  )

export { equivalentsOf, make, withReferenceSpellingsUnified }
export type { Type }
