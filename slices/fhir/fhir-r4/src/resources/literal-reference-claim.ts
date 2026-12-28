/**
 * A literal reference claim: a caller's say that one literal reference
 * names one thing. `EquivalentLiteralReferences.make` reads which literals
 * are equivalent off a caller's claims.
 *
 * @packageDocumentation
 */
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Option, pipe, Record } from 'effect'

/**
 * One claim: `literal`, a literal reference, names the thing under
 * `keyOfNamed`. The key is any string the caller gives every claim to one
 * thing and to no other thing.
 */
interface Type {
  readonly literal: string
  readonly keyOfNamed: string
}

/** The claim that `literal` names the thing under `keyOfNamed`. */
const make = (parts: Type): Type => parts

/** The claims among `claims` whose literal is claimed under one key alone, one per literal. */
const uncontested = (claims: readonly Type[]): readonly Type[] =>
  pipe(
    claims,
    Arr.groupBy(({ literal }) => literal),
    Record.toEntries,
    Arr.filterMap(([literal, claimsOfLiteral]) =>
      Option.map(
        onlyElement(Arr.dedupe(claimsOfLiteral.map(({ keyOfNamed }) => keyOfNamed))),
        (keyOfNamed) => make({ literal, keyOfNamed })
      )
    )
  )

/** The literals of `claims` under each key in them: every literal claimed under it, by the key. */
const literalsByKeyOfNamed = (
  claims: readonly Type[]
): Record.ReadonlyRecord<string, readonly string[]> =>
  pipe(
    claims,
    Arr.groupBy(({ keyOfNamed }) => keyOfNamed),
    Record.map(Arr.map(({ literal }) => literal))
  )

export { literalsByKeyOfNamed, make, uncontested }
export type { Type }
