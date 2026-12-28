/**
 * How well a stored resource matches a query, graded as FHIR's `$match`
 * grades a candidate (the `match-grade` extension's value set). A match's
 * grade is read off its basis (`MatchBasis.gradeOf`).
 *
 * @packageDocumentation
 */
import { Order } from 'effect'

/**
 * A candidate's grade: `certain`, `probable` and `possible`, as
 * `MatchBasis.gradeOf` gives them, and `certainly-not`, which the value set
 * holds and nothing here gives.
 */
type Type = 'certain' | 'probable' | 'possible' | 'certainly-not'

const RANK: { readonly [Grade in Type]: number } = {
  certain: 0,
  probable: 1,
  possible: 2,
  'certainly-not': 3,
}

/** Grades best first: `certain`, `probable`, `possible`, `certainly-not`. */
const bestFirst: Order.Order<Type> = Order.mapInput(Order.number, (grade: Type) => RANK[grade])

/** The worse of two grades: the later of them in {@link bestFirst}. */
const worseOf: (first: Type, second: Type) => Type = Order.max(bestFirst)

/**
 * Whether a match of `grade` is presumed to be of the same entity as the
 * query: it is `certain` or `probable`. A presumed match is taken as the
 * same until someone says otherwise; a `possible` one is only offered. In
 * FHIR's match-grade value set these are the grades whose definitions leave
 * additional review optional, where a `possible` match is one to review.
 */
const isPresumedMatch = (grade: Type): boolean => grade === 'certain' || grade === 'probable'

export { bestFirst, isPresumedMatch, worseOf }
export type { Type }
