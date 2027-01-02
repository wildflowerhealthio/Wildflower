/**
 * A write failure: why a write the reviewer sent did not end in an import.
 *
 * @packageDocumentation
 */
import type { EntryOutcome } from '@wildflowerhealthio/fhir-r4/clients'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { type Array as Arr, Data, Option } from 'effect'

/**
 * `NotSent` when the transaction never left for the FHIR server, so
 * nothing was written; `WouldReplaceStoredRecords` when it was not sent
 * because the server holds a record under a literal reference the write
 * creates, each in `literalReferences`, so nothing was written; `Refused`
 * when the server answered and refused it, so nothing was written;
 * `Unanswered` when no answer came back that says whether it was written,
 * so it may have been.
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotSent: Record<never, never>
  WouldReplaceStoredRecords: {
    readonly literalReferences: Arr.NonEmptyReadonlyArray<string>
  }
  Refused: { readonly outcomes: readonly EntryOutcome.Type[] }
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Unanswered: Record<never, never>
}>

const {
  NotSent,
  WouldReplaceStoredRecords,
  Refused,
  Unanswered,
  $match: match,
} = Data.taggedEnum<Type>()

/**
 * Whether `status` refuses the request as sent: a `4xx`. A `5xx` does not
 * say whether the transaction was written, since a gateway answers one for
 * a transaction it gave up waiting on, which may still commit.
 */
const isRefusal = (status: string): boolean =>
  Option.exists(HttpStatus.codeOf(status), (code) => code >= 400 && code < 500)

/**
 * The failure the `outcomes` of a transaction say: `None` when every one is
 * ok, `NotSent` when it was never sent (`HttpStatus.NOT_SENT_STATUS`), `Refused` when
 * every one that is not ok is a `4xx`, else `Unanswered`: a `5xx`, or no
 * readable answer (`HttpStatus.NO_RESPONSE_STATUS`).
 */
const fromOutcomes = (outcomes: readonly EntryOutcome.Type[]): Option.Option<Type> => {
  const failed = outcomes.filter(({ ok }) => !ok)
  if (failed.length === 0) return Option.none()
  if (failed.some(({ status }) => status === HttpStatus.NOT_SENT_STATUS))
    return Option.some(NotSent())
  return Option.some(
    failed.every(({ status }) => isRefusal(status)) ? Refused({ outcomes }) : Unanswered()
  )
}

export { fromOutcomes, match, NotSent, Unanswered, WouldReplaceStoredRecords }
export type { Type }
