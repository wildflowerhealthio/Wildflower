import {
  useIsMutating,
  useMutation,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query'
import {
  type BatchEntryOutcome,
  NO_RESPONSE_STATUS,
  persistBatchBundleOrFail,
  persistTransactionBundle,
  type WriteIssue,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, Effect } from 'effect'

import { strengthKeyOf, type StrengthSession } from './strength-session.ts'

/**
 * A write of lifting resources, as a screen holds it: `mutate` takes what
 * the write is made from, the resources to `PUT` unless it says otherwise.
 */
type StrengthWrite<Variables = readonly FhirResourceWithId[]> = UseMutationResult<
  readonly BatchEntryOutcome[],
  Error,
  Variables
>

/**
 * A write of lifting resources through `write`, under the lifter's key.
 *
 * @remarks
 * Once it settles, failed or not, it refetches the lifter's record and stays
 * pending until the refetch lands, so no screen offers a control over what
 * the server no longer holds. There are no optimistic cache edits. A retry is
 * the caller's to make with the same ids.
 */
const useStrengthWriteThrough = <Variables>({
  session,
  writeName,
  write,
  onWritten,
}: {
  readonly session: StrengthSession
  readonly writeName: string
  readonly write: (variables: Variables) => Promise<readonly BatchEntryOutcome[]>
  readonly onWritten: (variables: Variables) => void
}): StrengthWrite<Variables> => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...strengthKeyOf(session.patientId), writeName],
    mutationFn: write,
    onSuccess: (_outcomes, variables) => {
      onWritten(variables)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: strengthKeyOf(session.patientId) }),
  })
}

/**
 * A write of lifting resources: one batch `Bundle` through
 * `persistBatchBundleOrFail`, failing unless every entry was accepted.
 *
 * @param session - The launch it writes through
 * @param writeName - What it writes, the last segment of its mutation key
 *
 * @remarks
 * A batch's entries land independently, so a partly rejected write still
 * changed the record: it is read again whether the write failed or not
 * ({@link useStrengthWriteThrough}).
 */
const useStrengthWrite = (session: StrengthSession, writeName: string): StrengthWrite =>
  useStrengthWriteThrough({
    session,
    writeName,
    write: (resources: readonly FhirResourceWithId[]) =>
      session.runAuthed(persistBatchBundleOrFail(resources)),
    onWritten: () => undefined,
  })

/** The gateway statuses that can answer for a server that has already applied the transaction. */
const GATEWAY_STATUS_CODES: ReadonlySet<number> = new Set([502, 504])

/**
 * A transaction was not seen to be accepted. Either the server refused the
 * whole `Bundle` with `status`, so nothing in it was written; or nothing
 * says what the server did — no readable answer (`NO_RESPONSE_STATUS`), or
 * a gateway's `502` or `504`, which a relay in front of the server can give
 * after the server has applied it — so it may or may not have been written
 * ({@link TransactionNotAccepted.mayHaveBeenWritten}).
 */
class TransactionNotAccepted extends Data.TaggedError('TransactionNotAccepted')<{
  /** The server's answer to the bundle, as `"NNN Text"`, or `NO_RESPONSE_STATUS`. */
  readonly status: string
  /** What the server said was wrong. */
  readonly issues: readonly WriteIssue[]
}> {
  /** Whether the server may have applied the transaction: nothing readable, or only a gateway, answered. */
  get mayHaveBeenWritten(): boolean {
    return (
      this.status === NO_RESPONSE_STATUS ||
      GATEWAY_STATUS_CODES.has(Number.parseInt(this.status, 10))
    )
  }

  // Data.TaggedError leaves `.message` empty by default; this one is shown to the lifter.
  override get message(): string {
    if (this.mayHaveBeenWritten)
      return `${this.status === NO_RESPONSE_STATUS ? 'The server gave no answer' : `A gateway answered in the server’s place (${this.status})`}, so this workout may or may not have been saved. Your record has been read again.`
    const said = this.issues.map(({ text }) => text).filter((text) => text !== '')
    return `The server refused this (${[this.status, ...said].join(': ')}), so this attempt saved nothing. A workout is written as one FHIR transaction, which this server may not accept.`
  }
}

/** Whether a transaction failed with nothing to say what the server did, so it may have landed. */
const mayHaveBeenWritten = (writeError: unknown): boolean =>
  writeError instanceof TransactionNotAccepted && writeError.mayHaveBeenWritten

/**
 * `resources` written as one `transaction` `Bundle` through
 * `persistTransactionBundle`, rejecting with {@link TransactionNotAccepted}
 * unless the server accepted it.
 *
 * @remarks
 * A server refuses a transaction as a whole, so every entry carries the same
 * answer and the first one's is reported. The runtime rejects with a
 * `FiberFailure` around the failure; this rejects with the
 * `TransactionNotAccepted` itself, which a screen asks what happened.
 */
const persistTransactionOrFail = (
  session: StrengthSession,
  resources: readonly FhirResourceWithId[]
): Promise<readonly BatchEntryOutcome[]> =>
  session
    .runAuthed(
      Effect.flatMap(persistTransactionBundle(resources), (outcomes) =>
        Arr.match(
          outcomes.filter((outcome) => !outcome.ok),
          {
            onEmpty: () => Effect.succeed(outcomes),
            onNonEmpty: ([{ status, issues }]) =>
              Effect.fail(new TransactionNotAccepted({ status, issues })),
          }
        )
      )
    )
    .catch((caught: unknown) => Promise.reject(unwrapFiberFailure(caught)))

/**
 * A write of lifting resources that lands whole or not at all: one
 * `transaction` `Bundle` ({@link persistTransactionOrFail}) of what
 * `resourcesToWrite` resolves to for the change `mutate` is given.
 *
 * @param session - The launch it writes through
 * @param writeName - What it writes, the last segment of its mutation key
 * @param resourcesToWrite - What a change writes, worked out when the write
 *   starts — after reading the record afresh, say; when it rejects, nothing
 *   is written and the write fails with what it rejected with
 * @param onWritten - Run with the change once a write of it succeeds, even after the screen that
 *   started it has unmounted (a `mutate` call's own `onSuccess` is not)
 *
 * @remarks
 * The write is pending from the moment `resourcesToWrite` is asked, and the
 * record is read again once it settles, as after {@link useStrengthWrite}'s.
 */
const useStrengthTransactionWrite = <Change>(
  session: StrengthSession,
  writeName: string,
  resourcesToWrite: (change: Change) => Promise<readonly FhirResourceWithId[]>,
  onWritten: (change: Change) => void = () => undefined
): StrengthWrite<Change> =>
  useStrengthWriteThrough({
    session,
    writeName,
    write: (change: Change) =>
      resourcesToWrite(change).then((resources) => persistTransactionOrFail(session, resources)),
    onWritten,
  })

/** Whether any lifting write for the lifter is in flight: every screen's controls wait on it. */
const useStrengthWriting = (session: StrengthSession): boolean =>
  useIsMutating({ mutationKey: strengthKeyOf(session.patientId) }) > 0

export {
  mayHaveBeenWritten,
  type StrengthWrite,
  TransactionNotAccepted,
  useStrengthTransactionWrite,
  useStrengthWrite,
  useStrengthWriting,
}
