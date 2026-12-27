import type { Derivation, DerivationPlan, Generation } from '@wildflowerhealthio/derivation-core'

/**
 * Reads a rule's sources and what it has stored for the patient, every page,
 * and makes the plan. `generate` writes it and reads again.
 *
 * @remarks
 * The zone is the browser's. The SMART client is the app's, from
 * `fhir-r4-react`'s context: the app must hold `Observation.rs`,
 * `Observation.cud` and `Provenance.cud`.
 */
type DerivationReading =
  | { readonly kind: 'reading' }
  | { readonly kind: 'unreadable'; readonly problem: unknown }
  | {
      readonly kind: 'read'
      readonly plan: DerivationPlan.Type
      /** Sources found that did not decode, said on the notice and never hidden. */
      readonly sourcesLeftOut: number
      readonly generate: () => Promise<Generation.Counts>
    }

declare const useDerivationPlan: (
  derivation: Derivation.Type<unknown>,
  patientId: string
) => DerivationReading

export { useDerivationPlan }
export type { DerivationReading }
