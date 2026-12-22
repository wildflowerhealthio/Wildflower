import { Array, Data, Effect, Option, type ParseResult, Schema } from 'effect'

import type * as Bundle from '../data-types/resources/bundle.ts'
import { HttpStatus } from '../http/index.ts'
import {
  type FhirResourceWithId,
  literalReferenceOf,
  StoredResourceSchema,
} from '../resources/index.ts'
import { batchOfGets } from './batch-of-gets.ts'
import {
  FhirR4ResourcesHttpApiClient,
  type FhirR4ResourcesClientShape,
} from './fhir-r4-resources-http-api-client.ts'

/**
 * Several reads in one round trip: a FHIR `POST /` `batch` Bundle whose
 * entries are each a `GET <Type>/<id>`.
 *
 * @packageDocumentation
 */

/**
 * A read of a batch the server answered with a status other than a `2xx`, a
 * `404` or a `410`, or did not answer at all ({@link HttpStatus.NO_RESPONSE_STATUS}):
 * not "nothing stored", since nothing says what is.
 */
class BatchReadRejected extends Data.TaggedError('BatchReadRejected')<{
  /** The literal reference read, `<Type>/<id>`. */
  readonly literalReference: string
  /** The entry's echoed status, `"NNN Text"`, or {@link HttpStatus.NO_RESPONSE_STATUS}. */
  readonly status: string
}> {}

/**
 * A read of a batch the server answered with a resource stored under
 * another literal reference than the one read: not the resource stored
 * under it, nor "nothing stored", since nothing says what is.
 */
class BatchReadAnsweredAnotherResource extends Data.TaggedError(
  'BatchReadAnsweredAnotherResource'
)<{
  /** The literal reference read, `<Type>/<id>`. */
  readonly literalReference: string
  /** The literal reference of the resource the server answered with. */
  readonly answeredLiteralReference: string
}> {}

/** The statuses that say nothing is stored under a literal reference: `404 Not Found` and `410 Gone`. */
const NOTHING_STORED_CODES: ReadonlySet<number> = new Set([404, 410])

/** One entry of a batch-response: a read's answer. */
type ResponseEntry = Bundle.BundleValue<unknown>['entry'][number]

/** What submitting the batch can fail with: the typed client's own failures for `POST /`. */
type BatchSubmitFailure = Effect.Effect.Error<
  ReturnType<FhirR4ResourcesClientShape['Bundle']['Submit']>
>

/** What a read of a batch can fail with, the batch submitted. */
type BatchReadFailure =
  | BatchReadRejected
  | BatchReadAnsweredAnotherResource
  | ParseResult.ParseError

/** `storedResource` if it is stored under `literalReference`, else {@link BatchReadAnsweredAnotherResource}. */
const storedResourceUnder = (
  literalReference: string,
  storedResource: FhirResourceWithId
): Effect.Effect<FhirResourceWithId, BatchReadAnsweredAnotherResource> => {
  const answeredLiteralReference = literalReferenceOf(storedResource)
  return answeredLiteralReference === literalReference
    ? Effect.succeed(storedResource)
    : Effect.fail(
        new BatchReadAnsweredAnotherResource({ literalReference, answeredLiteralReference })
      )
}

/**
 * The stored resource a read's answer holds: `None` for a `404` or a `410`,
 * the entry's resource decoded as a stored resource for a `2xx`, and
 * {@link BatchReadRejected} for any other status or no answer. A resource
 * stored under another literal reference than `literalReference` is
 * {@link BatchReadAnsweredAnotherResource}.
 */
const storedResourceOfEntry = (
  literalReference: string,
  entry: ResponseEntry | undefined
): Effect.Effect<Option.Option<FhirResourceWithId>, BatchReadFailure> => {
  const status = entry?.response?.status ?? HttpStatus.NO_RESPONSE_STATUS
  if (Option.exists(HttpStatus.codeOf(status), (code) => NOTHING_STORED_CODES.has(code)))
    return Effect.succeed(Option.none())
  if (!HttpStatus.lineIsSuccess(status))
    return Effect.fail(new BatchReadRejected({ literalReference, status }))
  return Schema.decodeUnknown(StoredResourceSchema)(entry?.resource).pipe(
    Effect.flatMap((storedResource) => storedResourceUnder(literalReference, storedResource)),
    Effect.map(Option.some<FhirResourceWithId>)
  )
}

/**
 * Read each of `literalReferences` as one `POST /` `batch` Bundle, one
 * `GET <Type>/<id>` entry each, and give the resource stored under each, at
 * its position.
 *
 * @remarks
 * A read the server answers `404` or `410` has nothing stored. Any other
 * failed read, an answer that does not decode as a stored resource, an
 * answer stored under another literal reference than the one read, or a
 * failure to submit the batch fails the whole call. Nothing is submitted for
 * no reads.
 *
 * @param literalReferences - The reads, `<Type>/<id>` each, in the order
 *   their answers are given
 * @returns The resource stored under each, `None` where nothing is
 */
const readInBatch = (
  literalReferences: readonly string[]
): Effect.Effect<
  readonly Option.Option<FhirResourceWithId>[],
  BatchSubmitFailure | BatchReadFailure,
  FhirR4ResourcesHttpApiClient
> =>
  Array.match(literalReferences, {
    onEmpty: () => Effect.succeed([]),
    onNonEmpty: (read) =>
      Effect.gen(function* () {
        const client = yield* FhirR4ResourcesHttpApiClient
        const response = yield* client.Bundle.Submit({ payload: batchOfGets(read) })
        // FHIR R4 § 3.2.5.2: a batch-response holds one entry per request
        // entry, in the same order.
        return yield* Effect.forEach(read, (literalReference, index) =>
          storedResourceOfEntry(literalReference, response.entry[index])
        )
      }),
  })

export { BatchReadAnsweredAnotherResource, BatchReadRejected, readInBatch }
export type { BatchReadFailure, BatchSubmitFailure }
