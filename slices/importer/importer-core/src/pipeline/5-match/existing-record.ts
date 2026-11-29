/**
 * An existing record: a server record an incoming record could merge into,
 * and how the plan comes to know of it.
 *
 * @packageDocumentation
 */
import type { MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data } from 'effect'

/** How the plan comes to know of an existing record. */
type KnownBy = Data.TaggedEnum<{
  /** A search matched it: the matcher's grade and what it was found by. */
  MatchedBySearch: {
    readonly grade: MatchGrade.Type
    readonly evidence: ResourceMatch.Evidence
  }
  /** The server holds it under the id Place derived for the record; no search found it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  FoundUnderDerivedId: Record<never, never>
  /** The reviewer chose it; nothing the plan read from the server offered it. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  ChosenByReviewer: Record<never, never>
}>

const { MatchedBySearch, FoundUnderDerivedId, ChosenByReviewer } = Data.taggedEnum<KnownBy>()

/** An existing record an incoming record could merge into: its stored resource, and how the plan knows of it. */
interface Type {
  readonly resource: FhirResourceWithId
  readonly knownBy: KnownBy
}

export { ChosenByReviewer, MatchedBySearch, FoundUnderDerivedId }
export type { KnownBy, Type }
