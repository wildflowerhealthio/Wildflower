import { Data, type Option } from 'effect'

import type { FhirRequest } from './fhir-exchange.ts'
import type * as SearchQuery from './search-query.ts'
import type * as StoredResource from './stored-resource.ts'

/**
 * What a request asks the server to do (R4 § http.html), once its method,
 * target and body have been read.
 *
 * @packageDocumentation
 */

/** Which stored version an update's `If-Match` lets it replace. */
type ExpectedVersion = Data.TaggedEnum<{
  /** `*`: whichever version is stored, so long as one is. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  AnyStored: Record<never, never>
  /** `W/"3"`: that version alone. */
  Exactly: { readonly versionId: StoredResource.VersionId }
}>

const ExpectedVersion = Data.taggedEnum<ExpectedVersion>()

/** One entry of a transaction: its request, and the URL other entries name its resource by. */
interface TransactionEntry {
  readonly request: FhirRequest
  readonly fullUrl: Option.Option<string>
}

type Interaction = Data.TaggedEnum<{
  /** `GET <Type>/<id>`. */
  Read: { readonly literalReference: StoredResource.LiteralReference }
  /** `POST <Type>`: the server names the new resource. */
  Create: { readonly resource: StoredResource.SubmittedResource }
  /** `PUT <Type>/<id>`: creates at that address when nothing is stored there. */
  Update: {
    readonly resource: StoredResource.IdentifiedResource
    /** The version `If-Match` says the update replaces, when it is sent. */
    readonly expectedVersion: Option.Option<ExpectedVersion>
  }
  /** `GET <Type>?…` or `POST <Type>/_search`. */
  Search: { readonly query: SearchQuery.Type }
  /** A `batch` Bundle `POST`ed to the base: each entry answered on its own. */
  Batch: { readonly entries: readonly FhirRequest[] }
  /** A `transaction` Bundle `POST`ed to the base: every entry applied, or none. */
  Transaction: { readonly entries: readonly TransactionEntry[] }
}>

const {
  Read,
  Create,
  Update,
  Search,
  Batch,
  Transaction,
  $is: is,
  $match: match,
} = Data.taggedEnum<Interaction>()

export {
  Batch,
  Create,
  ExpectedVersion,
  is,
  match,
  Read,
  Search,
  Transaction,
  type TransactionEntry,
  type Interaction as Type,
  Update,
}
