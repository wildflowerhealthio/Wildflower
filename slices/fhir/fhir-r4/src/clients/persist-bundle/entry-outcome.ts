/**
 * What a caller reads of each entry of a bundle write: the resource it
 * targeted, its status line, whether that status is a success, and the
 * issues the server gave for it.
 *
 * @packageDocumentation
 */
import { unknownErrorToString } from '@wildflowerhealthio/kitchen-sink'
import { Option } from 'effect'

import type * as Bundle from '../../data-types/resources/bundle.ts'
import type { FhirResourceWithId } from '../../resources/index.ts'
import * as HttpStatus from '../http-status.ts'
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
 * {@link HttpStatus.NOT_SENT_STATUS} when nothing was sent, and
 * {@link HttpStatus.NO_RESPONSE_STATUS} when the server said nothing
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

/**
 * One response status across a set of outcomes, with the outcomes that
 * resolved to it.
 */
interface StatusGroup<TOutcome extends Type> {
  /** The echoed status (`"201 Created"`, `"422 Unprocessable Entity"`, {@link HttpStatus.NO_RESPONSE_STATUS}). */
  readonly status: string
  /** Whether this status is a success (a 2xx). */
  readonly ok: boolean
  /** The outcomes that resolved to this status, in encounter order. */
  readonly outcomes: readonly TOutcome[]
}

/**
 * Group outcomes by their response status, for a results view: failures
 * first, then by ascending HTTP code, a status with no numeric code (the
 * {@link HttpStatus.NO_RESPONSE_STATUS} and
 * {@link HttpStatus.NOT_SENT_STATUS} sentinels) last within its
 * success or failure band.
 *
 * @param outcomes - Every outcome to group, from one bundle or several
 * @returns One {@link StatusGroup} per distinct status, sorted for display
 */
const groupByStatus = <TOutcome extends Type>(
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
      const codeA = Option.getOrElse(HttpStatus.codeOf(a.status), () => Number.NaN)
      const codeB = Option.getOrElse(HttpStatus.codeOf(b.status), () => Number.NaN)
      if (Number.isNaN(codeA)) return Number.isNaN(codeB) ? 0 : 1
      if (Number.isNaN(codeB)) return -1
      return codeA - codeB
    })
}

export { failedUnder, groupByStatus, issuesOfCause, issuesOfOperationOutcome, make }
export type { Issue, Report, StatusGroup, Type }
