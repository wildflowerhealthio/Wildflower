/**
 * A write failure: why a write the reviewer sent did not end in an import.
 *
 * @packageDocumentation
 */
import type { BatchEntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { Data, Option } from 'effect'

/**
 * `Refused` when the FHIR server answered and refused the transaction, so
 * nothing was written; `Unanswered` when no answer came back that says
 * whether the transaction was written, so it may have been.
 */
type Type = Data.TaggedEnum<{
  Refused: { readonly outcomes: readonly BatchEntryOutcome[] }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unanswered: Record<never, never>
}>

const { Refused, Unanswered, $match: match } = Data.taggedEnum<Type>()

/**
 * Whether `status` refuses the request as sent: a `4xx`. A `5xx` does not
 * say whether the transaction was written, since a gateway answers one for
 * a transaction it gave up waiting on, which may still commit.
 */
const isRefusal = (status: string): boolean => {
  const code = Number.parseInt(status, 10)
  return code >= 400 && code < 500
}

/**
 * The failure the `outcomes` of a transaction say: `None` when every one is
 * ok, `Refused` when every one that is not is a `4xx`, else `Unanswered`: a
 * `5xx`, or no readable answer (`NO_RESPONSE_STATUS`).
 */
const fromOutcomes = (outcomes: readonly BatchEntryOutcome[]): Option.Option<Type> => {
  const failed = outcomes.filter(({ ok }) => !ok)
  if (failed.length === 0) return Option.none()
  return Option.some(
    failed.every(({ status }) => isRefusal(status)) ? Refused({ outcomes }) : Unanswered()
  )
}

export { fromOutcomes, match, Unanswered }
export type { Type }
