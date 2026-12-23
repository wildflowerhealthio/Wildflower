/**
 * An existing record: a server record an incoming record could merge into,
 * and how the plan comes to know of it.
 *
 * @packageDocumentation
 */
import type { MatchGrade } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data } from 'effect'

/** How the plan comes to know of an existing record. */
type KnownBy = Data.TaggedEnum<{
  /** A search matched it, at the search's grade. */
  FoundBySearch: { readonly grade: MatchGrade.Type }
  /** Another incoming record this one matches, at `grade`, goes into it; no search found it for this record at as good a grade. */
  FoundThroughIncomingRecord: { readonly grade: MatchGrade.Type }
  /** The server holds it under the id Place derived for the record; no search found it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FoundUnderDerivedId: Record<never, never>
  /** The reviewer chose it, for this record or for one this record was to merge into; nothing the plan read from the server offered it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChosenByReviewer: Record<never, never>
}>

const { FoundBySearch, FoundThroughIncomingRecord, FoundUnderDerivedId, ChosenByReviewer } =
  Data.taggedEnum<KnownBy>()

/** An existing record an incoming record could merge into: its server resource, and how the plan knows of it. */
interface Type {
  readonly resource: FhirResourceWithId
  readonly knownBy: KnownBy
}

export { ChosenByReviewer, FoundBySearch, FoundThroughIncomingRecord, FoundUnderDerivedId }
export type { KnownBy, Type }
