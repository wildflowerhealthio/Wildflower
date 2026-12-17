import type { HttpClientError } from '@effect/platform'
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Effect, Option, Schema } from 'effect'

import * as Bundle from '../data-types/resources/bundle.ts'
import { SubmittedBundleSchema } from '../http-api-definition/bundle.ts'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  literalReferenceOf,
} from '../resources/index.ts'
import * as Telemetry from '../telemetry/index.ts'
import { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import { describeResource, type ResourceWriteTarget } from './persist-resources.ts'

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
 * Each resource is encoded through {@link FhirResourceSchema} before it goes
 * in the bundle, since the endpoint's loose entry type encodes nothing.
 *
 * Every entry is reported with what the server said. A response bundle gives
 * each entry its own echoed status and issues. An error answer to the whole
 * `POST /` (a refused transaction, a proxy's `502`, an auth layer's `401`)
 * gives every entry that answer's status, as `"NNN Text"`, and its body's
 * issues: an OperationOutcome's, or one issue carrying the body as text.
 * When nothing was sent (a resource that does not encode, a request that
 * could not be made), every entry is failed under {@link NOT_SENT_STATUS}.
 * When the server said nothing readable, every entry is failed under
 * {@link NO_RESPONSE_STATUS}: a request that got no answer, a `2xx` to a
 * batch whose body is not a response bundle. One bad server response cannot
 * silently drop the batch.
 *
 * A transaction lands every entry or none, so a `2xx` answer to one says
 * every entry landed: every entry is reported under that status, ok, when
 * the body cannot be read, and an entry the response bundle holds no
 * response for under `200 OK`. A `202 Accepted` is not one: it says the
 * server took the bundle to carry out later, so whether it lands is
 * unknown, {@link NO_RESPONSE_STATUS}.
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

/**
 * One issue the server reported for an entry, from its `response.outcome`
 * OperationOutcome — the human-readable reason behind a status.
 */
interface WriteIssue {
  /** `fatal` | `error` | `warning` | `information`, verbatim. */
  readonly severity: string
  /** The `IssueType` code, verbatim (`not-found`, `invariant`, …). */
  readonly code: string
  /** The best available message: `details.text`, else `diagnostics`, else empty. */
  readonly text: string
}

/**
 * One resource's outcome in a batch bundle: the resource it targeted, the
 * echoed HTTP status, whether that status is a success, and any diagnostics
 * the server attached.
 *
 * @remarks
 * `status` is the server's echoed `"NNN Text"` verbatim when there was a
 * response entry, and the HTTP status of the server's answer, as `"NNN Text"`,
 * when it answered the whole bundle with an error or a transaction with a
 * `2xx` it could not read. It is the sentinel {@link NOT_SENT_STATUS} when
 * nothing was sent, and {@link NO_RESPONSE_STATUS} when the server said
 * nothing readable: the round trip got no answer, a `2xx` answer to a batch
 * could not be read, or its response bundle holds no entry for the resource.
 * A caller can always group by `status` without a special case.
 */
interface BatchEntryOutcome {
  readonly target: ResourceWriteTarget
  readonly status: string
  readonly ok: boolean
  readonly issues: readonly WriteIssue[]
}

/**
 * The `status` a resource gets when the server said nothing readable for it:
 * the request never got an answer, or a `2xx` answer to a batch could not be
 * read as a response bundle (or held no entry for the resource).
 */
const NO_RESPONSE_STATUS = 'No response'

/**
 * The `status` a resource gets when nothing was sent, so nothing was
 * written: a resource failed to encode before leaving the client, or the
 * request could not be made (its body did not encode, or its url is not
 * one).
 */
const NOT_SENT_STATUS = 'Not sent'

/**
 * The standard reason phrase of each HTTP status a FHIR server, or a proxy or
 * auth layer in front of one, can plausibly answer a `POST /` with.
 */
const REASON_PHRASES: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

/**
 * HTTP status `code` as `"NNN Text"`, the form an entry's `response.status`
 * takes, or the bare number when it has no phrase in {@link REASON_PHRASES}.
 */
const statusLine = (code: number): string => {
  const phrase = REASON_PHRASES[code]
  return phrase === undefined ? `${code}` : `${code} ${phrase}`
}

/** The issues an OperationOutcome carries, as {@link WriteIssue}s. */
const issuesOf = (outcome: Bundle.OperationOutcomeType | null | undefined): readonly WriteIssue[] =>
  (outcome?.issue ?? []).map((issue) => ({
    severity: issue.severity,
    code: issue.code,
    text: issue.details?.text ?? issue.diagnostics ?? '',
  }))

/**
 * Whether an `entry.response.status` string reports success — FHIR echoes the
 * HTTP status verbatim (`"200 OK"`, `"201 Created"`, `"404 Not Found"`), so we
 * read the leading three digits.
 */
const statusOk = (status: string): boolean => successCode(Number.parseInt(status, 10))

/** Whether HTTP status `code` is a success, a `2xx`. */
const successCode = (code: number): boolean => code >= 200 && code < 300

/** The two `Bundle.type`s a submission of PUT entries is sent as. */
type BundleWriteType = 'batch' | 'transaction'

/** What came back for a submitted bundle, before what it says of each entry. */
type BundleAnswer = Data.TaggedEnum<{
  /** Nothing was sent: a resource or the payload did not encode, or the request could not be made. */
  NotSent: { readonly cause: unknown }
  /** Sent, and nothing readable came back: a transport failure, or anything unforeseen. */
  NoAnswer: { readonly cause: unknown }
  /** A non-2xx answer to the whole bundle: a refusal, a proxy's `502`, an auth layer's `401`. */
  ErrorAnswer: { readonly code: number; readonly body: string }
  /** A `202`: taken to carry out later (FHIR's asynchronous request pattern), so whether it lands is unknown. */
  Accepted: { readonly cause: unknown }
  /** Any other `2xx`, whose body could not be read as a response bundle. */
  CarriedOutUnread: { readonly code: number; readonly cause: unknown }
  /** A response bundle: an entry response per submitted entry. */
  Responded: { readonly response: Bundle.BundleValue<unknown> }
}>

/** The constructors and matchers of {@link BundleAnswer}. */
const BundleAnswer = Data.taggedEnum<BundleAnswer>()

/**
 * What a {@link HttpClientError.ResponseError} says: a `2xx` is an answer
 * whose body the client could not read; any other is an error answer to the
 * whole bundle, a refusal included, with its body.
 */
const responseErrorAnswer = (error: HttpClientError.ResponseError): Effect.Effect<BundleAnswer> => {
  const code = error.response.status
  if (!successCode(code)) {
    return error.response.text.pipe(
      Effect.orElseSucceed(() => ''),
      Effect.map((body) => BundleAnswer.ErrorAnswer({ code, body }))
    )
  }
  return Effect.succeed(
    code === 202
      ? BundleAnswer.Accepted({ cause: error })
      : BundleAnswer.CarriedOutUnread({ code, cause: error })
  )
}

/**
 * What a {@link HttpClientError.RequestError} says: a request that could not
 * be made (its body did not encode, or its url is not one) sent nothing;
 * one that failed in transport may have reached the server.
 */
const requestErrorAnswer = (error: HttpClientError.RequestError): BundleAnswer =>
  error.reason === 'Transport'
    ? BundleAnswer.NoAnswer({ cause: error })
    : BundleAnswer.NotSent({ cause: error })

/** What an answer says of one entry: a {@link BatchEntryOutcome} but its target. */
type EntryReport = Omit<BatchEntryOutcome, 'target'>

/** An entry failed under `status`, for the reasons in `issues`. */
const failedUnder = (status: string, issues: readonly WriteIssue[]): EntryReport => ({
  status,
  ok: false,
  issues,
})

/** `cause` as the one issue of an entry it failed. */
const issuesOfCause = (cause: unknown): readonly WriteIssue[] => [
  { severity: 'error', code: 'exception', text: unknownErrorToString(cause) },
]

/** A response body read as an OperationOutcome, when it is one. */
const decodeOperationOutcome = Schema.decodeUnknownOption(
  Schema.parseJson(Bundle.OperationOutcomeSchema)
)

/**
 * The issues of an error answer's `body`: its OperationOutcome's when it is
 * one, else one issue whose text is the body (empty when there was none, or
 * it could not be read).
 */
const issuesOfErrorBody = (body: string): readonly WriteIssue[] =>
  decodeOperationOutcome(body).pipe(
    Option.map(issuesOf),
    Option.getOrElse((): readonly WriteIssue[] => [
      { severity: 'error', code: 'exception', text: body },
    ])
  )

/**
 * An entry of a bundle of `bundleType` that the server carried out without
 * saying how the entry went. A transaction lands every entry or none, so
 * the entry landed, under `status`. A batch's entries land on their own, so
 * whether it did is unknown: {@link NO_RESPONSE_STATUS}, with `issues`, not
 * `status`, which would read as a success to `statusOk`.
 */
const carriedOutUnreported = (
  bundleType: BundleWriteType,
  status: string,
  issues: readonly WriteIssue[]
): EntryReport =>
  bundleType === 'transaction'
    ? { status, ok: true, issues: [] }
    : failedUnder(NO_RESPONSE_STATUS, issues)

/** The report an entry's `response` gives: its echoed status and its issues. */
const reportOfResponse = (response: Bundle.EntryResponseType): EntryReport => ({
  status: response.status,
  ok: statusOk(response.status),
  issues: issuesOf(response.outcome),
})

/** `resource` under `report`, as its outcome. */
const outcomeOf = (resource: FhirResourceWithId, report: EntryReport): BatchEntryOutcome => ({
  target: describeResource(resource),
  ...report,
})

/**
 * Each of `resources`' outcomes, at its position, from `answer` to the bundle
 * of `bundleType` that submitted `submitted`.
 *
 * @remarks
 * An answer to the whole bundle gives every resource one report. A response
 * bundle gives each the response for its `Type/id`, paired by position with
 * the submitted entries: FHIR § 3.2.5.2 says a batch-response bundle holds
 * one entry per request entry, in the same order. A resource the response
 * bundle holds no response for (a truncated response) was carried out
 * unreported, under `200 OK`.
 */
const outcomesFromAnswer = (
  bundleType: BundleWriteType,
  submitted: readonly FhirResourceWithId[],
  resources: ReadonlyArray<FhirResourceWithId>,
  answer: BundleAnswer
): readonly BatchEntryOutcome[] => {
  const everyEntry = (report: EntryReport): readonly BatchEntryOutcome[] =>
    resources.map((resource) => outcomeOf(resource, report))
  return BundleAnswer.$match(answer, {
    NotSent: ({ cause }) => everyEntry(failedUnder(NOT_SENT_STATUS, issuesOfCause(cause))),
    NoAnswer: ({ cause }) => everyEntry(failedUnder(NO_RESPONSE_STATUS, issuesOfCause(cause))),
    ErrorAnswer: ({ code, body }) =>
      everyEntry(failedUnder(statusLine(code), issuesOfErrorBody(body))),
    Accepted: ({ cause }) => everyEntry(failedUnder(NO_RESPONSE_STATUS, issuesOfCause(cause))),
    CarriedOutUnread: ({ code, cause }) =>
      everyEntry(carriedOutUnreported(bundleType, statusLine(code), issuesOfCause(cause))),
    Responded: ({ response }) => {
      const responseByUrl = new Map(
        Arr.zip(submitted, response.entry ?? []).map(
          ([resource, entry]) => [literalReferenceOf(resource), entry.response] as const
        )
      )
      return resources.map((resource) =>
        Option.fromNullable(responseByUrl.get(literalReferenceOf(resource))).pipe(
          Option.map(reportOfResponse),
          Option.getOrElse(() => carriedOutUnreported(bundleType, statusLine(200), [])),
          (report) => outcomeOf(resource, report)
        )
      )
    },
  })
}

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

/**
 * Submit a decoded batch as one FHIR `POST /` Bundle of `bundleType`,
 * reporting every resource's outcome — success or failure — as data: what
 * {@link persistBatchBundle} and {@link persistTransactionBundle} are.
 *
 * @param bundleType - `batch` or `transaction`
 * @param resources - The batch to write
 * @returns One {@link BatchEntryOutcome} per resource of `resources`, at its
 *   position: its echoed status, whether that status succeeded, and any server
 *   diagnostics. An error answer to the whole bundle gives every submitted
 *   resource that answer's status and its body's issues; a bundle never sent
 *   gives it {@link NOT_SENT_STATUS}, and a round trip with nothing readable
 *   {@link NO_RESPONSE_STATUS}, each with the underlying cause as an issue;
 *   a `2xx` to a transaction gives it a success — never failing, so one bad
 *   batch cannot fail the caller's run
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
): Effect.Effect<ReadonlyArray<BatchEntryOutcome>, never, FhirR4ResourcesHttpApiClient> =>
  Effect.gen(function* () {
    const submitted = submittedOnce(resources)
    if (submitted.length === 0) return []

    const client = yield* FhirR4ResourcesHttpApiClient
    // The endpoint carries `entry.resource: Schema.Any` (see http-api-definition/
    // bundle.ts for why the entry-body type is deliberately loose), so nothing
    // encodes an entry's resource on the way out: each is encoded here, into
    // its wire form. A decoded resource keeps every unset choice slot as
    // `null` (`effectiveDateTime: null` beside an `effectivePeriod`), which is
    // not FHIR JSON — and HFS reads such an `Observation.effective` as the null,
    // indexing no `date` for it.
    const payloadOf = (encoded: ReadonlyArray<unknown>): Bundle.BundleValue<unknown> => ({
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
      entry: Arr.zip(submitted, encoded).map(([resource, wire]) => ({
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
      })),
    })

    // The payload is encoded here, as the endpoint encodes it, so a payload
    // that does not encode is a bundle never sent, and a `ParseError` from
    // the submit below can only be its `200` answer's body.
    const encodedPayload = Effect.forEach(submitted, (resource) =>
      Schema.encode(FhirResourceSchema)(resource)
    ).pipe(
      Effect.map(payloadOf),
      Effect.tap((payload) => Schema.encode(SubmittedBundleSchema)(payload))
    )

    const answer = yield* Effect.matchEffect(encodedPayload, {
      onFailure: (cause) => Effect.succeed(BundleAnswer.NotSent({ cause })),
      onSuccess: (payload) =>
        client.Bundle.Submit({ payload }).pipe(
          Effect.map((response) => BundleAnswer.Responded({ response })),
          // The client reads a declared 400 as its typed error with the body, and
          // a declared 403 or 503 without one.
          Effect.catchTags({
            BundleBadRequest: (badRequest) =>
              Effect.succeed(BundleAnswer.ErrorAnswer({ code: 400, body: badRequest.body })),
            Forbidden: () => Effect.succeed(BundleAnswer.ErrorAnswer({ code: 403, body: '' })),
            ServiceUnavailable: () =>
              Effect.succeed(BundleAnswer.ErrorAnswer({ code: 503, body: '' })),
            // Every other non-2xx: the server's own answer for the bundle.
            ResponseError: responseErrorAnswer,
            RequestError: (error) => Effect.succeed(requestErrorAnswer(error)),
            // The `200` answer's body is not a response bundle.
            ParseError: (error) =>
              Effect.succeed(BundleAnswer.CarriedOutUnread({ code: 200, cause: error })),
          }),
          // Any other whole-bundle failure is every entry's, so it cannot
          // silently drop the batch.
          Effect.catchAll((cause: unknown) => Effect.succeed(BundleAnswer.NoAnswer({ cause })))
        ),
    })

    return outcomesFromAnswer(bundleType, submitted, resources, answer)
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
): Effect.Effect<ReadonlyArray<BatchEntryOutcome>, never, FhirR4ResourcesHttpApiClient> =>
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
): Effect.Effect<ReadonlyArray<BatchEntryOutcome>, never, FhirR4ResourcesHttpApiClient> =>
  persistBundle('transaction', resources)

/**
 * Some entries of a batch were not accepted: each one the server answered with
 * a non-2xx status (the status of its answer to the whole bundle, for every
 * entry, when it refused it), or with nothing readable
 * ({@link NO_RESPONSE_STATUS}, which every entry gets when the round trip
 * got no readable answer), or never sent ({@link NOT_SENT_STATUS}).
 */
class BatchEntriesRejected extends Data.TaggedError('BatchEntriesRejected')<{
  /** A one-line summary naming each rejected entry's target and status. */
  readonly message: string
  /** Each rejected resource's outcome, in the order handed in. */
  readonly rejected: Arr.NonEmptyReadonlyArray<BatchEntryOutcome>
  /** How many resources the batch was handed, accepted or not. */
  readonly submittedCount: number
}> {}

/** One rejected outcome as `Type/id (status)`, for {@link BatchEntriesRejected}'s message. */
const describeRejected = (outcome: BatchEntryOutcome): string =>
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
  ReadonlyArray<BatchEntryOutcome>,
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

/**
 * One response status across a set of batch outcomes, with the outcomes that
 * resolved to it.
 */
interface StatusGroup<TOutcome extends BatchEntryOutcome> {
  /** The echoed status (`"201 Created"`, `"422 Unprocessable Entity"`, {@link NO_RESPONSE_STATUS}). */
  readonly status: string
  /** Whether this status is a success (a 2xx). */
  readonly ok: boolean
  /** The outcomes that resolved to this status, in encounter order. */
  readonly outcomes: readonly TOutcome[]
}

/** The leading numeric HTTP code of a status string, or `NaN` when it has none. */
const statusCode = (status: string): number => Number.parseInt(status, 10)

/**
 * Group batch outcomes by their response status, for a results view: failures
 * first, then by ascending HTTP code, a status with no numeric code (the
 * {@link NO_RESPONSE_STATUS} and {@link NOT_SENT_STATUS} sentinels) last
 * within its success or failure band.
 *
 * @param outcomes - Every outcome to group, from one bundle or several
 * @returns One {@link StatusGroup} per distinct status, sorted for display
 */
const groupByStatus = <TOutcome extends BatchEntryOutcome>(
  outcomes: readonly TOutcome[]
): readonly StatusGroup<TOutcome>[] => {
  const groups = new Map<string, TOutcome[]>()
  for (const outcome of outcomes) {
    const bucket = groups.get(outcome.status)
    if (bucket === undefined) groups.set(outcome.status, [outcome])
    else bucket.push(outcome)
  }
  return [...groups.entries()]
    .map(([status, grouped]): StatusGroup<TOutcome> => ({
      status,
      ok: grouped[0]?.ok ?? true,
      outcomes: grouped,
    }))
    .toSorted((a, b) => {
      if (a.ok !== b.ok) return a.ok ? 1 : -1
      const codeA = statusCode(a.status)
      const codeB = statusCode(b.status)
      if (Number.isNaN(codeA)) return Number.isNaN(codeB) ? 0 : 1
      if (Number.isNaN(codeB)) return -1
      return codeA - codeB
    })
}

export {
  BatchEntriesRejected,
  type BatchEntryOutcome,
  groupByStatus,
  NO_RESPONSE_STATUS,
  NOT_SENT_STATUS,
  persistBatchBundle,
  persistBatchBundleOrFail,
  persistTransactionBundle,
  statusOk,
  type StatusGroup,
  type WriteIssue,
}
