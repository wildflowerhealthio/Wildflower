import type { Array } from 'effect'

/**
 * One parameter a resource type can be searched and sorted by.
 *
 * @remarks
 * A parameter says what it reads, not how a value is compared: each kind's
 * comparison is one rule in `operations/matches-filter.ts`, and which
 * parameters a type has is the table in `operations/search-parameters.ts`.
 *
 * @packageDocumentation
 */

/**
 * How a parameter's values are written and compared (R4 § search.html#ptypes):
 *
 * - `token`: a `code`, `Coding`, `CodeableConcept` or `Identifier`, as `system|code` or a bare `code`.
 * - `reference`: a `Reference`, as `Type/id` or a bare `id`, or a `canonical`, as its URL or the `id` or `Type/id` its URL ends in.
 * - `string`: a string, a `HumanName` or an `Address`, by a case- and accent-folded prefix.
 * - `date`: a `date`, `dateTime`, `instant` or `Period`, by the period a prefixed date value names.
 */
type Kind = 'token' | 'reference' | 'string' | 'date'

interface SearchParameter {
  /** As a query names it: `patient`, `based-on`, `_id`. */
  readonly name: string
  readonly kind: Kind
  /**
   * The top-level elements whose values it reads, any of which may match:
   * `['subject']`, `['effectiveDateTime', 'effectivePeriod']`,
   * `['name.family']` one level down.
   */
  readonly elements: Array.NonEmptyReadonlyArray<string>
  /** For a `reference`, the one target type a bare id means: `Patient` for `patient`. */
  readonly targetType: string | null
  /**
   * For a `token` over `code` elements, which name no system themselves, the
   * one system their binding implies: `http://hl7.org/fhir/list-status` for a
   * List's `status`.
   */
  readonly impliedSystem: string | null
}

/** A `token` parameter named `name`, reading `elements`. */
const token = (name: string, elements: Array.NonEmptyReadonlyArray<string>): SearchParameter => ({
  name,
  kind: 'token',
  elements,
  targetType: null,
  impliedSystem: null,
})

/** A `token` parameter named `name`, reading `elements` that are each a `code` bound to `impliedSystem`. */
const tokenOverCode = (
  name: string,
  elements: Array.NonEmptyReadonlyArray<string>,
  impliedSystem: string
): SearchParameter => ({ ...token(name, elements), impliedSystem })

/**
 * A `reference` parameter named `name`, reading `elements`, where a bare id
 * means a resource of `targetType` (or of any type, for `null`).
 */
const reference = (
  name: string,
  elements: Array.NonEmptyReadonlyArray<string>,
  targetType: string | null
): SearchParameter => ({ name, kind: 'reference', elements, targetType, impliedSystem: null })

/** A `string` parameter named `name`, reading `elements`. */
const string = (name: string, elements: Array.NonEmptyReadonlyArray<string>): SearchParameter => ({
  name,
  kind: 'string',
  elements,
  targetType: null,
  impliedSystem: null,
})

/** A `date` parameter named `name`, reading `elements`. */
const date = (name: string, elements: Array.NonEmptyReadonlyArray<string>): SearchParameter => ({
  name,
  kind: 'date',
  elements,
  targetType: null,
  impliedSystem: null,
})

export { date, type Kind, reference, string, type SearchParameter as Type, token, tokenOverCode }
