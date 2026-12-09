import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { StatusSchema } from './consent.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Consent` search parameters the typed client can express — paging plus
 * nine filters, a subset of FHIR R4 § Consent.search.
 *
 * @remarks
 * `status` is narrowed to the `Consent` value set and takes one code. `date`
 * (matched against `dateTime`) and `period` (against `provision.period`)
 * are each one {@link DateSearchParam.Schema}. The token parameters
 * (`identifier`, `scope`, `category`) and the reference parameters
 * (`patient`, `actor`, matched against `provision.actor.reference`) pass
 * through as written, so a comma-joined value matches any of its parts. The
 * narrowings are catalogued in `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  status: Schema.optional(StatusSchema),
  patient: Schema.optional(Schema.String),
  actor: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  category: Schema.optional(Schema.String),
  date: Schema.optional(DateSearchParam.Schema),
  period: Schema.optional(DateSearchParam.Schema),
})

/** Decoded {@link SearchParams} — one `Consent` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
