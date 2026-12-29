import {
  type Derivation,
  DerivationPlan,
  type DerivationProvenance,
  Generation,
} from '@wildflowerhealthio/derivation-core'
import {
  type BatchSubmitFailure,
  FhirR4ResourcesHttpApiClient,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, DateTime, Effect, Option } from 'effect'

/**
 * The most derived values one transaction writes. Each is an Observation and
 * its Provenance, so a transaction holds twice as many entries, and the
 * rule's device.
 */
const VALUES_PER_TRANSACTION = 100

/**
 * What pressing Generate did.
 *
 * - `Written`: every transaction landed.
 * - `Stopped`: one failed, and none after it was sent. `written` counts
 *   those before it.
 */
type GenerateOutcome = Data.TaggedEnum<{
  Written: { readonly written: Generation.Counts }
  Stopped: { readonly written: Generation.Counts; readonly problem: BatchSubmitFailure }
}>

const GenerateOutcome = Data.taggedEnum<GenerateOutcome>()

const NOTHING_WRITTEN: Generation.Counts = { new: 0, updated: 0, orphaned: 0 }

/** `written` with `more` added to each count. */
const countsAddedTo = (written: Generation.Counts, more: Generation.Counts): Generation.Counts => ({
  new: written.new + more.new,
  updated: written.updated + more.updated,
  orphaned: written.orphaned + more.orphaned,
})

/**
 * Write `plan` to the FHIR server as transactions of at most
 * {@link VALUES_PER_TRANSACTION} values each, one after another, stopping at
 * the first that fails.
 *
 * @remarks
 * Each transaction carries the rule's device, and every Observation in it
 * beside its Provenance, so a part-way stop leaves nothing half written:
 * what landed is simply current when the record is read again.
 *
 * The clock is read once, so every Provenance of one Generate says the same
 * `recorded`. No person is named as asking: the sign-in does not keep the
 * grant's `fhirUser`.
 */
const generatePlan = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  plan: DerivationPlan.Type
): Effect.Effect<GenerateOutcome, never, FhirR4ResourcesHttpApiClient> =>
  Effect.gen(function* () {
    const client = yield* FhirR4ResourcesHttpApiClient
    const asked: DerivationProvenance.Asked = {
      askedBy: Option.none(),
      recorded: yield* DateTime.now,
    }
    return yield* Effect.reduce(
      DerivationPlan.chunksOf(plan, VALUES_PER_TRANSACTION),
      NOTHING_WRITTEN,
      (written, part) =>
        Option.match(Generation.toTransaction(derivation, asked, part), {
          onNone: () => Effect.succeed(written),
          onSome: (transaction) =>
            client.Bundle.Submit({ payload: transaction }).pipe(
              Effect.as(countsAddedTo(written, Generation.countsOf(part))),
              Effect.mapError((problem) => GenerateOutcome.Stopped({ written, problem }))
            ),
        })
    ).pipe(
      Effect.map((written) => GenerateOutcome.Written({ written })),
      Effect.merge
    )
  })

export { GenerateOutcome, generatePlan, VALUES_PER_TRANSACTION }
