/**
 * An existing record: a server record an incoming record could merge into,
 * and how the plan comes to know of it.
 *
 * @packageDocumentation
 */
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, Option } from 'effect'

/** How the plan comes to know of an existing record. */
type KnownBy = Data.TaggedEnum<{
  /** A search matched it, on `basis`, which gives its grade (`MatchBasis.gradeOf`). */
  FoundBySearch: { readonly basis: MatchBasis.Type }
  /** The server holds it under the id Place derived for the record; no search found it. It is an identity match of the record on `basis`. */
  FoundUnderDerivedId: { readonly basis: MatchBasis.Type }
  /** The reviewer chose it; nothing the plan read from the server offered it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChosenByReviewer: Record<never, never>
}>

const { FoundBySearch, FoundUnderDerivedId, ChosenByReviewer, $match } = Data.taggedEnum<KnownBy>()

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
  FoundBySearch: ({ basis }) => Option.some(basis),
  FoundUnderDerivedId: ({ basis }) => Option.some(basis),
  ChosenByReviewer: () => Option.none(),
})

/**
 * Whether an existing record known by `knownBy` is a record of another
 * patient than the incoming record: it is a match of it on
 * `IdentifierSharedByRecordsOfDifferentPatients` ({@link basisOf}).
 */
const isOfAnotherPatient = (knownBy: KnownBy): boolean =>
  Option.exists(basisOf(knownBy), MatchBasis.$is('IdentifierSharedByRecordsOfDifferentPatients'))

export { basisOf, ChosenByReviewer, FoundBySearch, FoundUnderDerivedId, isOfAnotherPatient }
export type { KnownBy, Type }
