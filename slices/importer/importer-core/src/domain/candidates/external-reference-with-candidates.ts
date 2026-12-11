/**
 * A external reference with candidates: a reference pointing outside the import
 * beside the server records found for its target.
 *
 * @remarks
 * An external reference names its target by an identifier no record of the
 * import carries (`RecordReferences.Type`'s `external`), so the server is
 * asked whether it holds that target.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import * as RecordWithCandidates from './record-with-candidates.ts'

/** One external reference and the server records found for its target, best grade first. */
interface Type {
  readonly externalReference: LogicalReference.Type
  readonly candidates: readonly ResourceMatch.Candidate[]
}

/** `externalReference` beside the `candidates` found for its target. */
const make = ({ externalReference, candidates }: Type): Type => ({ externalReference, candidates })

/** `externalReference` with nothing found for its target. */
const nothingFound = (externalReference: LogicalReference.Type): Type =>
  make({ externalReference, candidates: [] })

/** The server copies of the record the reference names: its candidates found by identifier. */
const serverCopiesOf = (externalReferenceWithCandidates: Type): readonly FhirResourceWithId[] =>
  RecordWithCandidates.foundByIdentifier(externalReferenceWithCandidates.candidates)

export { make, serverCopiesOf, nothingFound }
export type { Type }
