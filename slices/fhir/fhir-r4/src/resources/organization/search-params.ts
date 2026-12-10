import { Schema } from 'effect'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Organization` search parameters the typed client can express — paging
 * plus four filters, a subset of FHIR R4 § Organization.search.
 *
 * @remarks
 * `_id` and `identifier` are FHIR `token` parameters (a bare value or the
 * `system|value` form, passed through as written); `name` is a `string`
 * parameter matched against the organization's `name` and each `alias`, and
 * `address` against any part of any of its addresses, each passed through as
 * written too, so `a,b` matches either: a literal value goes through
 * `StringSearchParam.escape` first. The narrowings that remain are catalogued
 * in `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  address: Schema.optional(Schema.String),
})

/** Decoded {@link SearchParams} — one `Organization` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
