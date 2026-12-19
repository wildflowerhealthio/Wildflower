/**
 * The response of a bundle write: what came back for a submitted bundle, and
 * what that says of each entry.
 *
 * @packageDocumentation
 */
import type { HttpClientError } from '@effect/platform'
import { Array as Arr, Data, Effect, Option, Schema } from 'effect'

import * as Bundle from '../../data-types/resources/bundle.ts'
import { type FhirResourceWithId, literalReferenceOf } from '../../resources/index.ts'
import * as BundleEntryStatus from '../bundle-entry-status.ts'
import type { BatchSubmitFailure } from '../search-in-batch.ts'
import * as EntryOutcome from './entry-outcome.ts'
import type * as SubmittedBundle from './submitted-bundle.ts'

/** What came back for a submitted bundle, before what it says of each entry. */
type Type = Data.TaggedEnum<{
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

const {
  NotSent,
  NoAnswer,
  ErrorAnswer,
  Accepted,
  CarriedOutUnread,
  Responded,
  $match: match,
} = Data.taggedEnum<Type>()

/**
 * What a {@link HttpClientError.ResponseError} says: a `2xx` is an answer
 * whose body the client could not read; any other is an error answer to the
 * whole bundle, a refusal included, with its body.
 */
const fromResponseError = (error: HttpClientError.ResponseError): Effect.Effect<Type> => {
  const code = error.response.status
  if (!BundleEntryStatus.successCode(code)) {
    return error.response.text.pipe(
      Effect.orElseSucceed(() => ''),
      Effect.map((body) => ErrorAnswer({ code, body }))
    )
  }
  return Effect.succeed(
    code === 202 ? Accepted({ cause: error }) : CarriedOutUnread({ code, cause: error })
  )
}

/**
 * What a {@link HttpClientError.RequestError} says: a request that could not
 * be made (its body did not encode, or its url is not one) sent nothing;
 * one that failed in transport may have reached the server.
 */
const fromRequestError = (error: HttpClientError.RequestError): Type =>
  error.reason === 'Transport' ? NoAnswer({ cause: error }) : NotSent({ cause: error })

/**
 * What came back for `submission`, the typed client's `POST /` of an encoded
 * bundle: its response bundle, or what its failure says. Never fails, so one
 * bad server response cannot silently drop the bundle.
 */
const fromSubmission = (
  submission: Effect.Effect<Bundle.BundleValue<unknown>, BatchSubmitFailure>
): Effect.Effect<Type> =>
  submission.pipe(
    Effect.map((response) => Responded({ response })),
    // The client reads a declared 400 as its typed error with the body, and
    // a declared 403 or 503 without one.
    Effect.catchTags({
      BundleBadRequest: (badRequest) =>
        Effect.succeed(ErrorAnswer({ code: 400, body: badRequest.body })),
      Forbidden: () => Effect.succeed(ErrorAnswer({ code: 403, body: '' })),
      ServiceUnavailable: () => Effect.succeed(ErrorAnswer({ code: 503, body: '' })),
      // Every other non-2xx: the server's own answer for the bundle.
      ResponseError: fromResponseError,
      RequestError: (error) => Effect.succeed(fromRequestError(error)),
      // The `200` answer's body is not a response bundle: the bundle was
      // encoded before it was submitted, so a `ParseError` is the answer's.
      ParseError: (error) => Effect.succeed(CarriedOutUnread({ code: 200, cause: error })),
    }),
    // Any other whole-bundle failure is every entry's, so it cannot
    // silently drop the batch.
    Effect.catchAll((cause: unknown) => Effect.succeed(NoAnswer({ cause })))
  )

/** A response body read as an OperationOutcome, when it is one. */
const decodeOperationOutcome = Schema.decodeUnknownOption(
  Schema.parseJson(Bundle.OperationOutcomeSchema)
)

/**
 * The issues of an error answer's `body`: its OperationOutcome's when it is
 * one, else one issue whose text is the body (empty when there was none, or
 * it could not be read).
 */
const issuesOfErrorBody = (body: string): readonly EntryOutcome.Issue[] =>
  decodeOperationOutcome(body).pipe(
    Option.map(EntryOutcome.issuesOfOperationOutcome),
    Option.getOrElse((): readonly EntryOutcome.Issue[] => [
      { severity: 'error', code: 'exception', text: body },
    ])
  )

/**
 * An entry of a bundle of `bundleType` that the server carried out without
 * saying how the entry went. A transaction lands every entry or none, so
 * the entry landed, under `status`. A batch's entries land on their own, so
 * whether it did is unknown: {@link BundleEntryStatus.NO_RESPONSE_STATUS},
 * with `issues`, not `status`, which would read as a success to `BundleEntryStatus.statusOk`.
 */
const carriedOutUnreported = (
  bundleType: SubmittedBundle.BundleWriteType,
  status: string,
  issues: readonly EntryOutcome.Issue[]
): EntryOutcome.Report =>
  bundleType === 'transaction'
    ? { status, ok: true, issues: [] }
    : EntryOutcome.failedUnder(BundleEntryStatus.NO_RESPONSE_STATUS, issues)

/** The report an entry's `response` gives: its echoed status and its issues. */
const reportOfResponse = (response: Bundle.EntryResponseType): EntryOutcome.Report => ({
  status: response.status,
  ok: BundleEntryStatus.statusOk(response.status),
  issues: EntryOutcome.issuesOfOperationOutcome(response.outcome),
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
const intoEntryOutcomes = (
  answer: Type,
  {
    bundleType,
    submitted,
    resources,
  }: {
    readonly bundleType: SubmittedBundle.BundleWriteType
    readonly submitted: readonly FhirResourceWithId[]
    readonly resources: ReadonlyArray<FhirResourceWithId>
  }
): readonly EntryOutcome.Type[] => {
  const everyEntry = (report: EntryOutcome.Report): readonly EntryOutcome.Type[] =>
    resources.map((resource) => EntryOutcome.make(resource, report))
  return match(answer, {
    NotSent: ({ cause }) =>
      everyEntry(
        EntryOutcome.failedUnder(
          BundleEntryStatus.NOT_SENT_STATUS,
          EntryOutcome.issuesOfCause(cause)
        )
      ),
    NoAnswer: ({ cause }) =>
      everyEntry(
        EntryOutcome.failedUnder(
          BundleEntryStatus.NO_RESPONSE_STATUS,
          EntryOutcome.issuesOfCause(cause)
        )
      ),
    ErrorAnswer: ({ code, body }) =>
      everyEntry(
        EntryOutcome.failedUnder(BundleEntryStatus.statusLine(code), issuesOfErrorBody(body))
      ),
    Accepted: ({ cause }) =>
      everyEntry(
        EntryOutcome.failedUnder(
          BundleEntryStatus.NO_RESPONSE_STATUS,
          EntryOutcome.issuesOfCause(cause)
        )
      ),
    CarriedOutUnread: ({ code, cause }) =>
      everyEntry(
        carriedOutUnreported(
          bundleType,
          BundleEntryStatus.statusLine(code),
          EntryOutcome.issuesOfCause(cause)
        )
      ),
    Responded: ({ response }) => {
      const responseByUrl = new Map(
        Arr.zip(submitted, response.entry ?? []).map(
          ([resource, entry]) => [literalReferenceOf(resource), entry.response] as const
        )
      )
      return resources.map((resource) =>
        Option.fromNullable(responseByUrl.get(literalReferenceOf(resource))).pipe(
          Option.map(reportOfResponse),
          Option.getOrElse(() =>
            carriedOutUnreported(bundleType, BundleEntryStatus.statusLine(200), [])
          ),
          (report) => EntryOutcome.make(resource, report)
        )
      )
    },
  })
}

export { fromSubmission, intoEntryOutcomes, NotSent }
export type { Type }
