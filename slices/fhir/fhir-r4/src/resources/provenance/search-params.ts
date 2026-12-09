import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `Provenance` search parameters the typed client can express — paging
 * plus six filters, a subset of FHIR R4 § Provenance.search.
 *
 * @remarks
 * `target` (the records a Provenance is about), `patient` (a target that is
 * the Patient), `entity` (the records an activity used) and `agent` (who took
 * part) are FHIR `reference` parameters, passed through as written, so a
 * comma-joined value matches any of them. `recorded` is a
 * {@link DateSearchParam.Schema}. There is no `identifier`: R4 gives
 * `Provenance` no such element. The narrowings are catalogued in
 * `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  target: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  entity: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  recorded: Schema.optional(DateSearchParam.Schema),
})

/** Decoded {@link SearchParams} — one `Provenance` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
