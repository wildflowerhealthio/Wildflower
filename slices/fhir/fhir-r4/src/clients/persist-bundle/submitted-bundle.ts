/**
 * The request of a bundle write: the `POST /` Bundle of one `PUT` entry per
 * `Type/id`, each resource in its wire form.
 *
 * @packageDocumentation
 */
import { Effect, type ParseResult, Schema } from 'effect'

import type * as Bundle from '../../data-types/resources/bundle.ts'
import { SubmittedBundleSchema } from '../../http-api-definition/bundle.ts'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  literalReferenceOf,
} from '../../resources/index.ts'

/** The two `Bundle.type`s a submission of PUT entries is sent as. */
type BundleWriteType = 'batch' | 'transaction'

/** One entry of a submitted bundle. */
type Entry = Bundle.BundleValue<unknown>['entry'][number]

/**
 * The resources a bundle submits for `resources`: one per `Type/id`, the last
 * occurrence's, in the order each `Type/id` first appears.
 */
const submittedOnce = (
  resources: ReadonlyArray<FhirResourceWithId>
): readonly FhirResourceWithId[] => [
  ...new Map(
    resources.map((resource) => [literalReferenceOf(resource), resource] as const)
  ).values(),
]

/** The `PUT` entry writing `resource`, carrying `wire`, its encoded form, to its `Type/id`. */
const putEntryOf = (resource: FhirResourceWithId, wire: unknown): Entry => ({
  id: null,
  extension: [],
  modifierExtension: [],
  fullUrl: null,
  link: [],
  request: {
    id: null,
    extension: [],
    modifierExtension: [],
    method: 'PUT' as const,
    url: literalReferenceOf(resource),
    ifNoneMatch: null,
    ifModifiedSince: null,
    ifMatch: null,
    ifNoneExist: null,
  },
  resource: wire,
  response: null,
  search: null,
})

/** The Bundle of `bundleType` carrying `entries`. */
const bundleOf = (
  bundleType: BundleWriteType,
  entries: readonly Entry[]
): Bundle.BundleValue<unknown> => ({
  resourceType: 'Bundle' as const,
  type: bundleType,
  id: null,
  implicitRules: null,
  language: null,
  meta: null,
  identifier: null,
  link: [],
  signature: null,
  timestamp: null,
  total: null,
  entry: [...entries],
})

/**
 * The Bundle of `bundleType` writing `submitted`, one `PUT` entry each,
 * failing when a resource or the Bundle does not encode: a Bundle that fails
 * here is never sent.
 *
 * @remarks
 * The endpoint carries `entry.resource: Schema.Any` (see http-api-definition/
 * bundle.ts for why the entry-body type is deliberately loose), so nothing
 * encodes an entry's resource on the way out: each is encoded here, through
 * {@link FhirResourceSchema}, into its wire form. A decoded resource keeps
 * every unset choice slot as `null` (`effectiveDateTime: null` beside an
 * `effectivePeriod`), which is not FHIR JSON — and HFS reads such an
 * `Observation.effective` as the null, indexing no `date` for it.
 *
 * The Bundle is then encoded as the endpoint encodes it, so a `ParseError`
 * from submitting it can only be its `200` answer's body.
 */
const encode = (
  bundleType: BundleWriteType,
  submitted: readonly FhirResourceWithId[]
): Effect.Effect<Bundle.BundleValue<unknown>, ParseResult.ParseError> =>
  Effect.forEach(submitted, (resource) =>
    Schema.encode(FhirResourceSchema)(resource).pipe(
      Effect.map((wire) => putEntryOf(resource, wire))
    )
  ).pipe(
    Effect.map((entries) => bundleOf(bundleType, entries)),
    Effect.tap((payload) => Schema.encode(SubmittedBundleSchema)(payload))
  )

export { encode, submittedOnce }
export type { BundleWriteType }
