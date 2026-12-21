import type { HttpClientError } from '@effect/platform'
import { Array as Arr, Data, Effect, Option } from 'effect'

import type * as Bundle from '../../data-types/resources/bundle.ts'
import * as HttpStatus from '../../http/http-status.ts'
import { type FhirResourceWithId, literalReferenceOf } from '../../resources/index.ts'
import * as Telemetry from '../../telemetry/index.ts'
import { FhirR4ResourcesHttpApiClient } from '../fhir-r4-resources-http-api-client.ts'
import { bundleOfPuts, type BundleWriteType, submittedOnce } from './bundle-of-puts.ts'
import * as EntryOutcome from './entry-outcome.ts'

/**
 * Writing a whole decoded batch back to the FHIR store as one `POST /`
 * Bundle — one HTTP round trip carrying N PUT entries — with per-entry
 * failures returned as data: as a `batch` ({@link persistBatchBundle}), whose
 * entries land independently, or as a `transaction`
 * ({@link persistTransactionBundle}), whose entries land together or not at
 * all.
 *
 * @remarks
 * The bundle counterpart of {@link persistResources}, which fans one PUT out
 * per resource. Where `persistResources` owns retries + concurrency + a
 * per-resource span, this owns the batch as one wire round trip (the
 * importer's confirmed one-shot). Both report
 * `{@link ResourceWriteFailure}[]` on a `never` error channel — one bad entry
 * cannot fail the whole caller's run.
 *
 * A batch Bundle is FHIR R4 § 3.2.5 batch semantics: **entries are
 * independent**, so a per-entry non-2xx is that entry's failure only; the rest
 * of the bundle still applies. A transaction Bundle is § 3.2.6 transaction
 * semantics: the server applies **every entry or none**, answering a
 * `transaction-response` of 2xx entries, or refusing the whole Bundle with an
 * error status and an OperationOutcome. The Wildflower server (HFS on SQLite)
 * runs a transaction atomically; `fhir-r4-rust`'s `batch_bundle_at_base`
 * tests pin it.
 *
 * The request is `bundle-of-puts.ts`'s Bundle, the answer is read here, entry
 * by entry, and what a caller reads of each entry is `entry-outcome.ts`'s.
 *
 * Every entry is reported with what the server said. A response bundle gives
 * each entry its own echoed status and issues. An error answer to the whole
 * `POST /` (a refused transaction, a proxy's `502`, an auth layer's `401`)
 * gives every entry that answer's status, as `"NNN Text"`, and its body's
 * issues: an OperationOutcome's, or one issue carrying the body as text.
 * When nothing was sent (a resource that does not encode, a request that
 * could not be made), every entry is failed under
 * `HttpStatus.NOT_SENT_STATUS`. When the server said nothing
 * readable, every entry is failed under `HttpStatus.NO_RESPONSE_STATUS`:
 * a request that got no answer, a `2xx` to a batch whose body is not a
 * response bundle. One bad server response cannot silently drop the batch.
 *
 * A transaction lands every entry or none, so a `2xx` answer to one says
 * every entry landed: every entry is reported under that status, ok, when
 * the body cannot be read, and an entry the response bundle holds no
 * response for under `200 OK`. A `202 Accepted` is not one: it says the
 * server took the bundle to carry out later, so whether it lands is
 * unknown, `HttpStatus.NO_RESPONSE_STATUS`.
 *
 * Every resource handed in has an id (`FhirResourceWithId`), which its entry
 * is PUT to; the bundle carries one entry per `Type/id`, and the outcomes come
 * back one per resource handed in, at its position.
 *
 * Unlike {@link persistResources}, this reports the **whole** per-entry
 * outcome — every resource's echoed HTTP status and any
 * OperationOutcome diagnostics, success or failure — not just the failures, so
 * a caller (the importer's results view) can show what wrote alongside what
 * did not, grouped by response code, with the server's own messages.
 * {@link persistBatchBundleOrFail} is the same write for a caller with no
 * results view: it fails with {@link BatchEntriesRejected} unless every entry
 * was accepted.
 *
 * @packageDocumentation
 */

/** Gives a resource of the bundle its outcome. */
type OutcomeOfResource = (resource: FhirResourceWithId) => EntryOutcome.Type

/**
 * One answer for the whole bundle: every resource's outcome is `status`, for
 * the reasons in `issues`.
 */
const everyEntry =
  (status: string, issues: readonly EntryOutcome.Issue[]): OutcomeOfResource =>
  (resource) =>
    EntryOutcome.make(resource, status, issues)

/**
 * Nothing was sent: a resource or the Bundle did not encode, or the request
 * could not be made.
 */
const notSent = (cause: unknown): OutcomeOfResource =>
  everyEntry(HttpStatus.NOT_SENT_STATUS, EntryOutcome.issuesOfCause(cause))

/**
 * Nothing readable says how the bundle went: a transport failure, a `202`
 * taken to carry out later, or anything unforeseen.
 */
const noResponse = (cause: unknown): OutcomeOfResource =>
  everyEntry(HttpStatus.NO_RESPONSE_STATUS, EntryOutcome.issuesOfCause(cause))

/**
 * A non-2xx answer to the whole bundle: a refusal, a proxy's `502`, an auth
 * layer's `401`. Every entry failed under its status, for its body's issues.
 */
const errorAnswer = (code: number, body: string): OutcomeOfResource =>
  everyEntry(HttpStatus.lineOf(code), EntryOutcome.issuesOfErrorBody(body))

/**
 * The server answered a bundle of `bundleType` with the `2xx` `code` without
 * saying how each entry went. A transaction lands every entry or none, so
 * every entry landed, under that status. A batch's entries land on their
 * own, so whether one did is unknown: {@link HttpStatus.NO_RESPONSE_STATUS},
 * with `issues`, not the `2xx`, which would read as a success.
 */
const carriedOutUnreported = (
  bundleType: BundleWriteType,
  code: number,
  issues: readonly EntryOutcome.Issue[]
): OutcomeOfResource =>
  bundleType === 'transaction'
    ? everyEntry(HttpStatus.lineOf(code), [])
    : everyEntry(HttpStatus.NO_RESPONSE_STATUS, issues)

/**
 * What a {@link HttpClientError.RequestError} says: a request that could not
 * be made (its body did not encode, or its url is not one) sent nothing; one
 * that failed in transport may have reached the server.
 */
const outcomeUnderRequestError = (error: HttpClientError.RequestError): OutcomeOfResource =>
  error.reason === 'Transport' ? noResponse(error) : notSent(error)

/**
 * What a {@link HttpClientError.ResponseError} says of a bundle of
 * `bundleType`: a non-2xx is an error answer to the whole bundle, with its
 * body; a `202` took the bundle to carry out later (FHIR's asynchronous
 * request pattern), so whether it lands is unknown; any other `2xx` carried
 * it out, with a body the client could not read.
 */
const outcomeUnderResponseError = (
  bundleType: BundleWriteType,
  error: HttpClientError.ResponseError
): Effect.Effect<OutcomeOfResource> => {
  const code = error.response.status
  if (!HttpStatus.isSuccess(code)) {
    return error.response.text.pipe(
      Effect.orElseSucceed(() => ''),
      Effect.map((body) => errorAnswer(code, body))
    )
  }
  return Effect.succeed(
    code === 202
      ? noResponse(error)
      : carriedOutUnreported(bundleType, code, EntryOutcome.issuesOfCause(error))
  )
}

/**
 * What `response`, the response Bundle to a bundle of `bundleType` that
 * submitted `submitted`, says of each resource: the status and issues of the
 * entry response for its `Type/id`.
 *
 * @remarks
 * Response entries are paired by position with the submitted ones: FHIR
 * § 3.2.5.2 says a batch-response bundle holds one entry per request entry,
 * in the same order. A resource the response bundle holds no response for (a
 * truncated response) was carried out unreported, under `200 OK`.
 */
const outcomeInResponseBundle = (
  bundleType: BundleWriteType,
  submitted: readonly FhirResourceWithId[],
  response: Bundle.BundleValue<unknown>
): OutcomeOfResource => {
  const responseByUrl = new Map(
    Arr.zip(submitted, response.entry).map(
      ([resource, entry]) => [literalReferenceOf(resource), entry.response] as const
    )
  )
  return (resource) =>
    Option.fromNullable(responseByUrl.get(literalReferenceOf(resource))).pipe(
      Option.match({
        onNone: () => carriedOutUnreported(bundleType, 200, [])(resource),
        onSome: ({ status, outcome }) =>
          EntryOutcome.make(resource, status, EntryOutcome.issuesOfOperationOutcome(outcome)),
      })
    )
}

/**
 * Submit a decoded batch as one FHIR `POST /` Bundle of `bundleType`,
 * reporting every resource's outcome — success or failure — as data: what
 * {@link persistBatchBundle} and {@link persistTransactionBundle} are.
 *
 * @param bundleType - `batch` or `transaction`
 * @param resources - The batch to write
 * @returns One {@link EntryOutcome.Type} per resource of `resources`, at its
 *   position: its echoed status, whether that status succeeded, and any server
 *   diagnostics. An error answer to the whole bundle gives every submitted
 *   resource that answer's status and its body's issues; a bundle never sent
 *   gives it `HttpStatus.NOT_SENT_STATUS`, and a round trip with
 *   nothing readable `HttpStatus.NO_RESPONSE_STATUS`, each with the
 *   underlying cause as an issue; a `2xx` to a transaction gives it a
 *   success — never failing, so one bad batch cannot fail the caller's run
 *
 * @remarks
 * The bundle carries **one entry per `Type/id`**: when `resources` names one
 * twice (two overlapping exports of the same record), the last occurrence is
 * submitted, as a server applying both PUTs in turn would leave it, and each
 * position gets that entry's outcome. A transaction must, since FHIR R4
 * § 3.2.6 refuses one whose entries overlap. The outcomes are aligned with
 * the input, so a caller handing in several groups' resources splits them back
 * by each group's length.
 */
const persistBundle = (
  bundleType: BundleWriteType,
  resources: ReadonlyArray<FhirResourceWithId>
): Effect.Effect<ReadonlyArray<EntryOutcome.Type>, never, FhirR4ResourcesHttpApiClient> =>
  Effect.gen(function* () {
    const submitted = submittedOnce(resources)
    if (submitted.length === 0) return []

    const client = yield* FhirR4ResourcesHttpApiClient
    const outcomeOfResource = yield* bundleOfPuts(bundleType, submitted).pipe(
      Effect.matchEffect({
        onFailure: (cause) => Effect.succeed(notSent(cause)),
        onSuccess: (payload) =>
          client.Bundle.Submit({ payload }).pipe(
            Effect.map((response) => outcomeInResponseBundle(bundleType, submitted, response)),
            // The client reads a declared 400 as its typed error with the
            // body, and a declared 403 or 503 without one.
            Effect.catchTags({
              BundleBadRequest: ({ body }) => Effect.succeed(errorAnswer(400, body)),
              Forbidden: () => Effect.succeed(errorAnswer(403, '')),
              ServiceUnavailable: () => Effect.succeed(errorAnswer(503, '')),
              // Every other non-2xx, and a 2xx whose body the client could not read.
              ResponseError: (error) => outcomeUnderResponseError(bundleType, error),
              RequestError: (error) => Effect.succeed(outcomeUnderRequestError(error)),
              // The `200` answer's body is not a response bundle: the bundle
              // was encoded before it was submitted, so a `ParseError` is the
              // answer's.
              ParseError: (error) =>
                Effect.succeed(
                  carriedOutUnreported(bundleType, 200, EntryOutcome.issuesOfCause(error))
                ),
            }),
            // Any other whole-bundle failure is every entry's, so it cannot
            // silently drop the batch.
            Effect.catchAll((cause: unknown) => Effect.succeed(noResponse(cause)))
          ),
      })
    )

    return resources.map(outcomeOfResource)
  }).pipe(
    Effect.withSpan(Telemetry.Persist.Bundle.Span.Name, {
      attributes: {
        [Telemetry.Persist.Attributes.ResourceCount]: resources.length,
        [Telemetry.Persist.Attributes.BundleType]: bundleType,
      },
    })
  )

/**
 * Submit a decoded batch as one FHIR `POST /` `batch` Bundle: every entry
 * lands on its own, and each reports its own outcome.
 *
 * @param resources - The batch to write
 * @returns Every resource's outcome, at its position, as {@link persistBundle}
 *   gives it
 */
const persistBatchBundle = (
  resources: ReadonlyArray<FhirResourceWithId>
): Effect.Effect<ReadonlyArray<EntryOutcome.Type>, never, FhirR4ResourcesHttpApiClient> =>
  persistBundle('batch', resources)

/**
 * Submit a decoded batch as one FHIR `POST /` `transaction` Bundle: every
 * entry lands or none does, so resources that reference each other are
 * written as one unit.
 *
 * @param resources - The batch to write
 * @returns Every resource's outcome, at its position, as {@link persistBundle}
 *   gives it: all 2xx when the transaction landed (any `2xx` answer but a
 *   `202 Accepted` says so, read or not), every one failed under the server's refusal, its status and
 *   its issues, when it did not
 */
const persistTransactionBundle = (
  resources: ReadonlyArray<FhirResourceWithId>
): Effect.Effect<ReadonlyArray<EntryOutcome.Type>, never, FhirR4ResourcesHttpApiClient> =>
  persistBundle('transaction', resources)

/**
 * Some entries of a batch were not accepted: each one the server answered with
 * a non-2xx status (the status of its answer to the whole bundle, for every
 * entry, when it refused it), or with nothing readable
 * (`HttpStatus.NO_RESPONSE_STATUS`, which every entry gets when the
 * round trip got no readable answer), or never sent
 * (`HttpStatus.NOT_SENT_STATUS`).
 */
class BatchEntriesRejected extends Data.TaggedError('BatchEntriesRejected')<{
  /** A one-line summary naming each rejected entry's target and status. */
  readonly message: string
  /** Each rejected resource's outcome, in the order handed in. */
  readonly rejected: Arr.NonEmptyReadonlyArray<EntryOutcome.Type>
  /** How many resources the batch was handed, accepted or not. */
  readonly submittedCount: number
}> {}

/** One rejected outcome as `Type/id (status)`, for {@link BatchEntriesRejected}'s message. */
const describeRejected = (outcome: EntryOutcome.Type): string =>
  `${outcome.target.label}/${outcome.target.id} (${outcome.status})`

/**
 * Submit a decoded batch as one FHIR `POST /` bundle, failing unless every
 * entry was accepted.
 *
 * @param resources - The batch to write, each under the id it is PUT to
 * @returns An effect that succeeds with every entry's outcome when each one is
 *   a 2xx, and fails with {@link BatchEntriesRejected} otherwise
 *
 * @remarks
 * For a caller whose write is all-or-retry rather than a results view: it
 * mints its resources' ids once and submits them again on failure, so a
 * retried PUT overwrites what already landed instead of duplicating it. Batch
 * entries land independently, so a rejection does not undo the accepted
 * entries — the retry rewrites them unchanged.
 */
const persistBatchBundleOrFail = (
  resources: ReadonlyArray<FhirResourceWithId>
): Effect.Effect<
  ReadonlyArray<EntryOutcome.Type>,
  BatchEntriesRejected,
  FhirR4ResourcesHttpApiClient
> =>
  Effect.flatMap(persistBatchBundle(resources), (outcomes) =>
    Arr.match(
      outcomes.filter((outcome) => !outcome.ok),
      {
        onEmpty: () => Effect.succeed(outcomes),
        onNonEmpty: (rejected) =>
          Effect.fail(
            new BatchEntriesRejected({
              message: `${rejected.length} of ${outcomes.length} batch entries were rejected: ${rejected
                .map(describeRejected)
                .join(', ')}`,
              rejected,
              submittedCount: outcomes.length,
            })
          ),
      }
    )
  )

export {
  BatchEntriesRejected,
  persistBatchBundle,
  persistBatchBundleOrFail,
  persistTransactionBundle,
}
