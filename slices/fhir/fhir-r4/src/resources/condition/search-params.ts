import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Condition` search parameters the typed client can express — paging
 * plus nine filters, a subset of FHIR R4 § Condition.search.
 *
 * @remarks
 * `onset-date` is a {@link DateSearchParam.Schema}, matched by the server
 * against `onset[x]` as a `dateTime` or `Period`. `identifier`,
 * `clinical-status`, `verification-status`, `category`, `code`, `subject`
 * and `patient` pass through as written: the two statuses are tokens on
 * `CodeableConcept`s, so a bare code and the `system|code` form are both
 * values a caller may send. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  'clinical-status': Schema.optional(Schema.String),
  'verification-status': Schema.optional(Schema.String),
  category: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  subject: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  'onset-date': Schema.optional(DateSearchParam.Schema),
})

/** Decoded {@link SearchParams} — one `Condition` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
