/**
 * An existing record: a server record an incoming record could merge into,
 * and how the plan comes to know of it.
 *
 * @packageDocumentation
 */
import { MatchBasis, type MatchGrade } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Match, Option } from 'effect'

/**
 * How the plan comes to know of an existing record: for a reason the
 * matcher gives, or because someone chose it.
 */
type KnownBy = Data.TaggedEnum<{
  /** It matches the incoming record, on `basis` (`MatchBasis.Type`): found by identifier, under the id derived for the record, or by name. */
  Matched: { readonly basis: MatchBasis.Type }
  /** The reviewer chose it; nothing the plan read from the server offered it. */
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
 * Whether an existing record known by `knownBy` is a record of another
 * patient than the incoming record: it is a match of it on
 * `IdentifierSharedByRecordsOfDifferentPatients` ({@link basisOf}).
 */
const isOfAnotherPatient = (knownBy: KnownBy): boolean =>
  Option.exists(basisOf(knownBy), MatchBasis.$is('IdentifierSharedByRecordsOfDifferentPatients'))

/**
 * The grade a search gave a match on `basis`; `None` for one no search
 * found, which only sits under the id derived for the record.
 */
const searchGradeOfBasis: (basis: MatchBasis.Type) => Option.Option<MatchGrade.Type> =
  Match.type<MatchBasis.Type>().pipe(
    Match.tag(
      'StoredUnderIdDerivedFromIdentifier',
      'StoredUnderIdDerivedFromIdentifierAmongSeveralRecords',
      () => Option.none()
    ),
    Match.orElse((basis) => Option.some(MatchBasis.gradeOf(basis)))
  )

/**
 * The grade a search gave an existing record known by `knownBy`
 * ({@link searchGradeOfBasis}); `None` for one the reviewer chose, and for
 * one no search found.
 */
const searchGradeOf = (knownBy: KnownBy): Option.Option<MatchGrade.Type> =>
  Option.flatMap(basisOf(knownBy), searchGradeOfBasis)

export { basisOf, ChosenByReviewer, isOfAnotherPatient, Matched, searchGradeOf }
export type { KnownBy, Type }
