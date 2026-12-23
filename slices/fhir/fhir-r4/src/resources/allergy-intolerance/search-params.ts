import { Schema } from 'effect'

import * as DateSearchParam from '../search/date-search-param.ts'
import { CategorySchema, CriticalitySchema } from './allergy-intolerance.ts'

const NumFromStr = Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))

/**
 * The `AllergyIntolerance` search parameters the typed client can express —
 * paging plus nine filters, a subset of FHIR R4 § AllergyIntolerance.search.
 *
 * @remarks
 * `category` and `criticality` are narrowed to their R4 value sets; `date`
 * is a {@link DateSearchParam.Schema}, matched by the server against
 * `recordedDate`. `identifier`, `patient`, `clinical-status`,
 * `verification-status` and `code` pass through as written. The narrowings
 * are catalogued in `fhir-r4/docs/Client Capabilities Reference.md`.
 */
const SearchParams = Schema.Struct({
  _count: Schema.optional(NumFromStr.pipe(Schema.between(0, 1000))),
  _cursor: Schema.optional(Schema.String),
  _id: Schema.optional(Schema.String),
  identifier: Schema.optional(Schema.String),
  patient: Schema.optional(Schema.String),
  'clinical-status': Schema.optional(Schema.String),
  'verification-status': Schema.optional(Schema.String),
  category: Schema.optional(CategorySchema),
  code: Schema.optional(Schema.String),
  criticality: Schema.optional(CriticalitySchema),
  date: Schema.optional(DateSearchParam.Schema),
})

/** Decoded {@link SearchParams} — one `AllergyIntolerance` search query. */
type SearchParamsType = Schema.Schema.Type<typeof SearchParams>

export { SearchParams, type SearchParamsType }
