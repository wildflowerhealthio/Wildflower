/**
 * What a caller reads of each entry of a bundle write: the resource it
 * targeted, its status line, whether that status is a success, and the
 * issues the server gave for it.
 *
 * @packageDocumentation
 */
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'
import { Option, Schema } from 'effect'

import * as Bundle from '../../data-types/resources/bundle.ts'
import * as HttpStatus from '../../http/http-status.ts'
import type { FhirResourceWithId } from '../../resources/index.ts'
import { describeResource, type ResourceWriteTarget } from '../persist-resources.ts'

/**
 * One issue the server reported for an entry, from its `response.outcome`
 * OperationOutcome — the human-readable reason behind a status.
 */
interface Issue {
  /** `fatal` | `error` | `warning` | `information`, verbatim. */
  readonly severity: string
  /** The `IssueType` code, verbatim (`not-found`, `invariant`, …). */
  readonly code: string
  /** The best available message: `details.text`, else `diagnostics`, else empty. */
  readonly text: string
}

/**
 * One resource's outcome in a bundle write: the resource it targeted, the
 * echoed HTTP status, whether that status is a success, and any diagnostics
 * the server attached.
 *
 * @remarks
 * `status` is the server's echoed `"NNN Text"` verbatim when there was a
 * response entry, and the HTTP status of the server's answer, as `"NNN Text"`,
 * when it answered the whole bundle with an error or a transaction with a
 * `2xx` it could not read. It is {@link HttpStatus.NOT_SENT_STATUS} when
 * nothing was sent, and {@link HttpStatus.NO_RESPONSE_STATUS} when the server
 * said nothing readable: the round trip got no answer, a `2xx` answer to a
 * batch could not be read, or its response bundle holds no entry for the
 * resource. A caller can always group by `status` without a special case.
 */
interface Type {
  readonly target: ResourceWriteTarget
  readonly status: string
  readonly ok: boolean
  readonly issues: readonly Issue[]
}

/** `resource`'s outcome: answered with `status`, for the reasons in `issues`. */
const make = (resource: FhirResourceWithId, status: string, issues: readonly Issue[]): Type => ({
  target: describeResource(resource),
  status,
  ok: HttpStatus.lineIsSuccess(status),
  issues,
})

/** The issues an OperationOutcome carries, as {@link Issue}s. */
const issuesOfOperationOutcome = (
  outcome: Bundle.OperationOutcomeType | null | undefined
): readonly Issue[] =>
  (outcome?.issue ?? []).map((issue) => ({
    severity: issue.severity,
    code: issue.code,
    text: issue.details?.text ?? issue.diagnostics ?? '',
  }))

/** `text` as the one issue of an entry that failed with no OperationOutcome. */
const issuesOfText = (text: string): readonly Issue[] => [
  { severity: 'error', code: 'exception', text },
]

/** `cause` as the one issue of an entry it failed. */
const issuesOfCause = (cause: unknown): readonly Issue[] =>
  issuesOfText(unknownErrorToString(cause))

/** A response body read as an OperationOutcome, when it is one. */
const decodeOperationOutcome = Schema.decodeUnknownOption(
  Schema.parseJson(Bundle.OperationOutcomeSchema)
)

/**
 * The issues of an error answer's `body`: its OperationOutcome's when it is
 * one, else one issue whose text is the body (empty when there was none, or
 * it could not be read).
 */
const issuesOfErrorBody = (body: string): readonly Issue[] =>
  decodeOperationOutcome(body).pipe(
    Option.map(issuesOfOperationOutcome),
    Option.getOrElse(() => issuesOfText(body))
  )

export { issuesOfCause, issuesOfErrorBody, issuesOfOperationOutcome, make }
export type { Issue, Type }
