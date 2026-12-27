import type { Bundle } from '@wildflowerhealthio/fhir-r4/resources'

import type * as DerivationPlan from '../derivation-plan/derivation-plan.ts'
import type * as DerivationProvenance from '../derivation-provenance/derivation-provenance.ts'
import type * as Derivation from '../derivation/derivation.ts'

/**
 * A plan as the one transaction that carries it out: a PUT of each new and
 * updated Observation with a PUT of its Provenance, and a DELETE of each
 * orphaned Observation with its Provenance.
 *
 * @remarks
 * One transaction, so a derived Observation is never stored without its
 * Provenance. Current ones are not written: an untouched day keeps its
 * version and its Provenance's `recorded`.
 */
declare const toTransaction: (
  derivation: Derivation.Type<unknown>,
  plan: DerivationPlan.Type,
  asked: Pick<
    Parameters<typeof DerivationProvenance.make>[1],
    'askedBy' | 'assembler' | 'recorded'
  >
) => Bundle.Type

/** What a finished generation did, for the notice: "12 new, 1 updated". */
interface Counts {
  readonly new: number
  readonly updated: number
  readonly removed: number
}

declare const countsOf: (plan: DerivationPlan.Type) => Counts

export { countsOf, toTransaction }
export type { Counts }
