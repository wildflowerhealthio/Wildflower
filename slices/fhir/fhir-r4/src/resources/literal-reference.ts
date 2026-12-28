/**
 * A literal reference: what a FHIR `Reference.reference` names when it is a
 * URL to a resource, read by R4's own grammar for one: an optional base, an
 * R4 resource type, a logical id, and an optional version
 * (https://hl7.org/fhir/R4/references.html#literal).
 *
 * @packageDocumentation
 */
import { Equivalence, Option } from 'effect'

import * as ResourceType from './resource-type.ts'

/**
 * The resource a literal reference names: the server base it names, when it
 * is absolute; its type; its logical id; and the version it pins, when it
 * pins one.
 */
interface Type {
  readonly base: Option.Option<string>
  readonly resourceType: ResourceType.Type
  readonly id: string
  readonly version: Option.Option<string>
}

/**
 * R4's literal-reference grammar: an optional `http(s)` base ending in `/`,
 * a resource-type token, `/`, a logical id, and an optional
 * `/_history/<version>`. An id and a version are each 1 to 64 of
 * `A-Z a-z 0-9 - .`. A base's host and path segments are of
 * `A-Z a-z 0-9 - \ . : % $`, as in R4's grammar. R4's grammar allows an
 * empty host; this one does not, since `https:///Patient/1` names no server.
 */
const LITERAL_REFERENCE =
  /^(https?:\/\/[A-Za-z0-9\-\\.:%$]+\/(?:[A-Za-z0-9\-\\.:%$]*\/)*)?([A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})(?:\/_history\/([A-Za-z0-9\-.]{1,64}))?$/u

/**
 * The resource `literal` names, read by R4's grammar: relative
 * (`Patient/123`), absolute (`https://fhir.example/r4/Patient/123`, whose
 * base is `https://fhir.example/r4/`) or versioned
 * (`Patient/123/_history/2`). `None` for any other literal: a
 * `#fragment`, a `urn:`, a search URL, a URL of no resource, an id past 64
 * characters, a type token R4 does not define, or a base with no host or
 * with a character R4's grammar does not allow in one (`_`, `@`).
 */
const parse = (literal: string): Option.Option<Type> =>
  Option.fromNullable(LITERAL_REFERENCE.exec(literal)).pipe(
    Option.flatMap(([, base, token, id, version]) =>
      Option.liftPredicate(token, ResourceType.is).pipe(
        Option.flatMap((resourceType) =>
          Option.map(Option.fromNullable(id), (logicalId) => ({
            base: Option.fromNullable(base),
            resourceType,
            id: logicalId,
            version: Option.fromNullable(version),
          }))
        )
      )
    )
  )

/**
 * Whether the literals `first` and `second` name the same resource: both
 * read by R4's grammar ({@link parse}) with the same base, type and id,
 * whatever version either pins. Two literals the grammar does not read
 * both of (a `urn:`, a `#fragment`) name the same resource only when they
 * are written alike.
 *
 * @remarks
 * A relative literal and an absolute one never name the same resource
 * here: the server the relative one is held on is not known to be the
 * absolute one's.
 */
const nameSameResource = (first: string, second: string): boolean =>
  Option.zipWith(
    parse(first),
    parse(second),
    (firstNamed, secondNamed) =>
      Option.getEquivalence(Equivalence.string)(firstNamed.base, secondNamed.base) &&
      firstNamed.resourceType === secondNamed.resourceType &&
      firstNamed.id === secondNamed.id
  ).pipe(Option.getOrElse(() => first === second))

export { nameSameResource, parse }
export type { Type }
