/**
 * What a caller reads of each entry of a bundle write: the resource it
 * targeted, its status line, whether that status is a success, and the
 * issues the server gave for it.
 *
 * @packageDocumentation
 */
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'

import type * as Bundle from '../../data-types/resources/bundle.ts'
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
 * `2xx` it could not read. It is the sentinel
 * `HttpStatus.NOT_SENT_STATUS` when nothing was sent, and
 * `HttpStatus.NO_RESPONSE_STATUS` when the server said nothing
 * readable: the round trip got no answer, a `2xx` answer to a batch could not
 * be read, or its response bundle holds no entry for the resource. A caller
 * can always group by `status` without a special case.
 */
interface Type {
  readonly target: ResourceWriteTarget
  readonly status: string
  readonly ok: boolean
  readonly issues: readonly Issue[]
}

/** What an answer says of one entry: a {@link Type} but its target. */
type Report = Omit<Type, 'target'>

/** `resource` under `report`, as its outcome. */
const make = (resource: FhirResourceWithId, report: Report): Type => ({
  target: describeResource(resource),
  ...report,
})

/** An entry failed under `status`, for the reasons in `issues`. */
const failedUnder = (status: string, issues: readonly Issue[]): Report => ({
  status,
  ok: false,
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

/** `cause` as the one issue of an entry it failed. */
const issuesOfCause = (cause: unknown): readonly Issue[] => [
  { severity: 'error', code: 'exception', text: unknownErrorToString(cause) },
]

export { failedUnder, issuesOfCause, issuesOfOperationOutcome, make }
export type { Issue, Report, Type }
