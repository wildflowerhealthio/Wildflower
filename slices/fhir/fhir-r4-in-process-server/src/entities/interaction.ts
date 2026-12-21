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

type Interaction = Data.TaggedEnum<{
  /** `GET <Type>/<id>`. */
  Read: { readonly literalReference: StoredResource.LiteralReference }
  /** `POST <Type>`: the server names the new resource. */
  Create: { readonly resource: StoredResource.SubmittedResource }
  /** `PUT <Type>/<id>`: creates at that address when nothing is stored there. */
  Update: {
    readonly resource: StoredResource.IdentifiedResource
    /** The version `If-Match` says the update replaces. */
    readonly expectedVersion: Option.Option<StoredResource.VersionId>
  }
  /** `GET <Type>?…` or `POST <Type>/_search`. */
  Search: { readonly query: SearchQuery.Type }
  /** A `batch` Bundle `POST`ed to the base: each entry answered on its own. */
  Batch: { readonly entries: readonly FhirRequest[] }
  /** A `transaction` Bundle `POST`ed to the base: every entry applied, or none. */
  Transaction: { readonly entries: readonly FhirRequest[] }
}>

const {
  Read,
  Create,
  Update,
  Search,
  Batch,
  Transaction,
  $match: match,
} = Data.taggedEnum<Interaction>()

export { Batch, Create, match, Read, Search, Transaction, type Interaction as Type, Update }
