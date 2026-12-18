import { Array as Arr, Data, Effect } from 'effect'

import type { FhirResourceWithId } from '../../resources/index.ts'
import * as Telemetry from '../../telemetry/index.ts'
import { FhirR4ResourcesHttpApiClient } from '../fhir-r4-resources-http-api-client.ts'
import * as BundleAnswer from './bundle-answer.ts'
import type * as EntryOutcome from './entry-outcome.ts'
import * as SubmittedBundle from './submitted-bundle.ts'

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
 * The request is `submitted-bundle.ts`'s, the answer `bundle-answer.ts`'s, and
 * what a caller reads of each entry `entry-outcome.ts`'s.
 *
 * Every entry is reported with what the server said. A response bundle gives
 * each entry its own echoed status and issues. An error answer to the whole
 * `POST /` (a refused transaction, a proxy's `502`, an auth layer's `401`)
 * gives every entry that answer's status, as `"NNN Text"`, and its body's
 * issues: an OperationOutcome's, or one issue carrying the body as text.
 * When nothing was sent (a resource that does not encode, a request that
 * could not be made), every entry is failed under
 * `BundleEntryStatus.NOT_SENT_STATUS`. When the server said nothing
 * readable, every entry is failed under `BundleEntryStatus.NO_RESPONSE_STATUS`:
 * a request that got no answer, a `2xx` to a batch whose body is not a
 * response bundle. One bad server response cannot silently drop the batch.
 *
 * A transaction lands every entry or none, so a `2xx` answer to one says
 * every entry landed: every entry is reported under that status, ok, when
 * the body cannot be read, and an entry the response bundle holds no
 * response for under `200 OK`. A `202 Accepted` is not one: it says the
 * server took the bundle to carry out later, so whether it lands is
 * unknown, `BundleEntryStatus.NO_RESPONSE_STATUS`.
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
 *   gives it `BundleEntryStatus.NOT_SENT_STATUS`, and a round trip with
 *   nothing readable `BundleEntryStatus.NO_RESPONSE_STATUS`, each with the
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
  bundleType: SubmittedBundle.BundleWriteType,
  resources: ReadonlyArray<FhirResourceWithId>
): Effect.Effect<ReadonlyArray<EntryOutcome.Type>, never, FhirR4ResourcesHttpApiClient> =>
  Effect.gen(function* () {
    const submitted = SubmittedBundle.submittedOnce(resources)
    if (submitted.length === 0) return []

    const client = yield* FhirR4ResourcesHttpApiClient
    const answer = yield* Effect.matchEffect(SubmittedBundle.encode(bundleType, submitted), {
      onFailure: (cause) => Effect.succeed(BundleAnswer.NotSent({ cause })),
      onSuccess: (payload) => BundleAnswer.fromSubmission(client.Bundle.Submit({ payload })),
    })

    return BundleAnswer.intoEntryOutcomes(answer, { bundleType, submitted, resources })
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
 * (`BundleEntryStatus.NO_RESPONSE_STATUS`, which every entry gets when the
 * round trip got no readable answer), or never sent
 * (`BundleEntryStatus.NOT_SENT_STATUS`).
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
