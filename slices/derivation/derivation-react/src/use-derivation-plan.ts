import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Derivation } from '@wildflowerhealthio/derivation-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data } from 'effect'

import { type GenerateOutcome, generatePlan } from './generate-plan.ts'
import { type DerivationRead, readDerivation } from './read-derivation.ts'

/**
 * Where one rule's reading of one patient's record stands.
 *
 * - `Reading`: the pages are still arriving.
 * - `Unreadable`: a page failed, so there is no plan: a partial read would
 *   withdraw values whose sources it missed.
 * - `Read`: every page was read. `generate` writes the plan and reads again,
 *   and answers what it wrote once the new reading is in.
 */
type DerivationPlanReading = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Reading: Record<never, never>
  Unreadable: { readonly problem: unknown }
  Read: DerivationRead & { readonly generate: () => Promise<GenerateOutcome> }
}>

const DerivationPlanReading = Data.taggedEnum<DerivationPlanReading>()
const {
  Reading: readingInProgress,
  Unreadable: unreadableReading,
  Read: completeReading,
} = DerivationPlanReading

/**
 * Reads every page of `derivation`'s sources and of what it has stored for
 * `patientId` through the app's SMART client, and makes the plan.
 *
 * @remarks
 * The app's sign-in must grant reading every type the rule reads, and
 * writing `Observation`, `Provenance` and `Device`.
 */
const useDerivationPlan = <Source extends FhirResourceWithId>(
  derivation: Derivation.Type<Source>,
  patientId: string
): DerivationPlanReading => {
  const runSmart = useRunSmart()
  const queryClient = useQueryClient()
  const queryKey = ['derivation', derivation.canonical.href, derivation.version, patientId]
  const planQuery = useQuery({
    queryKey,
    queryFn: () => runSmart(readDerivation(derivation, patientId)),
  })

  if (planQuery.isPending) return readingInProgress()
  if (planQuery.isError) return unreadableReading({ problem: planQuery.error })
  const read = planQuery.data
  return completeReading({
    ...read,
    generate: async () => {
      const outcome = await runSmart(generatePlan(derivation, read.plan))
      await queryClient.invalidateQueries({ queryKey })
      return outcome
    },
  })
}

export { DerivationPlanReading, useDerivationPlan }
