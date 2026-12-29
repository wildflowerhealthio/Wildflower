/**
 * An existing record: a server record an incoming record could merge into,
 * and how the plan comes to know of it.
 *
 * @packageDocumentation
 */
import {
  MatchBasis,
  type MatchGrade,
  EvidenceOfDifferentEntities,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

/**
 * How the plan comes to know of an existing record: for a reason the
 * matcher gives, or because someone chose it.
 */
type KnownBy = Data.TaggedEnum<{
  /** It matches the incoming record, on `basis` (`MatchBasis.Type`): found by identifier, under the id derived for the record, or by name. */
  Matched: { readonly basis: MatchBasis.Type }
  /** The reviewer chose it, for this record or for one this record was to merge into; nothing the plan read from the server offered it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChosenByReviewer: Record<never, never>
}>

const { Matched, ChosenByReviewer, $match } = Data.taggedEnum<KnownBy>()

/** An existing record an incoming record could merge into: its server resource, and how the plan knows of it. */
interface Type {
  readonly resource: FhirResourceWithId
  readonly knownBy: KnownBy
}

/**
 * What an existing record known by `knownBy` is a match of the incoming
 * record on; `None` for one the reviewer chose, which nothing matched.
 */
const basisOf: (knownBy: KnownBy) => Option.Option<MatchBasis.Type> = $match({
  Matched: ({ basis }) => Option.some(basis),
  ChosenByReviewer: () => Option.none(),
})

/**
 * Whether what an existing record known by `knownBy` is a match of the
 * incoming record on ({@link basisOf}) holds evidence that the two are
 * records of different patients (`EvidenceOfDifferentEntities.OfDifferentPatients`).
 * `false` for one the reviewer chose, which nothing matched.
 */
const hasEvidenceOfDifferentPatients = (knownBy: KnownBy): boolean =>
  basisOf(knownBy).pipe(
    Option.flatMap(MatchBasis.evidenceOfDifferentEntitiesOf),
    Option.exists(EvidenceOfDifferentEntities.$is('OfDifferentPatients'))
  )

/**
 * The grade of an existing record known by `knownBy`: the one what it is a
 * match on gives (`MatchBasis.gradeOf`); `None` for one the reviewer chose,
 * which nothing matched.
 */
const gradeIfMatched = (knownBy: KnownBy): Option.Option<MatchGrade.Type> =>
  Option.map(basisOf(knownBy), MatchBasis.gradeOf)

export { basisOf, ChosenByReviewer, gradeIfMatched, hasEvidenceOfDifferentPatients, Matched }
export type { KnownBy, Type }
