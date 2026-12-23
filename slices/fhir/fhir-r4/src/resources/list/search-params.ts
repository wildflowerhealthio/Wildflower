import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { StatusSchema } from './list.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `List` search parameters the typed client can express — paging plus
 * nine filters, a subset of FHIR R4 § List.search.
 *
 * @remarks
 * `status` is narrowed to the `List.status` value set; `date` is a
 * {@link DateSearchParam.Schema}, matched by the server against `List.date`.
 * `_id`, `identifier` and `code` are `token` parameters, `subject`, `patient`
 * and `item` (the lists with an entry referencing the given resource)
 * `reference` parameters and `title` a `string` parameter, each passed
 * through as written, so several comma-joined values match any of them; a
 * literal value goes through `TokenSearchParam.escape` or
 * `StringSearchParam.escape` first. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  code: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  item: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  date: Schema.optional(DateSearchParam.Schema),
})

/** Decoded {@link SearchParams} — one `List` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
